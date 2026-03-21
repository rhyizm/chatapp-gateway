import { serve } from "@hono/node-server";
import { Hono } from "hono";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { getFirstMessageEvent, getTo, push } from "./lib/line";
import {
  callAgent,
  getFollowUserId,
  getTextMessage,
  getUser,
  handleModeSwitch,
  handleRefresh,
  parsePayload,
  verifyLineSignature,
} from "./lib/utils/lineWebhook";
import { incrementUserChatRollups } from "./lib/db/userChatRollups";
import getDb from "./lib/db/client";
import { users } from "./lib/db/schema";
import { getUserByLineId } from "./lib/db/users";
import { callInheritanceConsultantAgent } from "./lib/ai/callInheritanceConsultantAgent";
import { fetchMailMessage, fetchAttachments } from "./lib/graphClient";
import { upsertMailMessage, insertMailAttachment } from "./lib/db/mailMessages";
import { createSlackApp } from "./lib/slack/app";

const loadLocalSettingsEnv = () => {
  const settingsPath = path.resolve(process.cwd(), "local.settings.json");
  if (!fs.existsSync(settingsPath)) return;

  try {
    const raw = fs.readFileSync(settingsPath, "utf8");
    const parsed = JSON.parse(raw) as { Values?: Record<string, string> };
    if (!parsed.Values) return;

    for (const [key, value] of Object.entries(parsed.Values)) {
      if (process.env[key] == null && value != null) {
        process.env[key] = String(value);
      }
    }
  } catch (error) {
    console.warn(`[WARN] Failed to load local.settings.json: ${(error as Error).message}`);
  }
};

loadLocalSettingsEnv();

// Slack Bolt App（env var ロード後に初期化。未設定なら null）
const slackSetup = createSlackApp();

const app = new Hono();

const parseAdminIds = (value: string | undefined): string[] =>
  (value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

const logger = {
  log: (message: string) => console.log(message),
  warn: (message: string) => console.warn(message),
  error: (message: string) => console.error(message),
};

app.post("/api/line", async (c) => {
  /**
   * ----------------------------------------------------------------------------
   * 環境変数の取得
   * ----------------------------------------------------------------------------
   */
  const channelSecret = process.env.LINE_CHANNEL_SECRET;
  const channelAccessToken = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  const adminIds = parseAdminIds(process.env.SYSTEM_ADMIN_IDS);
  const dailyLimit = Number(process.env.DAILY_CHAT_LIMIT ?? "0");
  const monthlyLimit = Number(process.env.MONTHLY_CHAT_LIMIT ?? "0");
  const hasDailyLimit = Number.isFinite(dailyLimit) && dailyLimit > 0;
  const hasMonthlyLimit = Number.isFinite(monthlyLimit) && monthlyLimit > 0;
  if (!channelSecret || !channelAccessToken) {
    logger.error("LINE_CHANNEL_SECRET / LINE_CHANNEL_ACCESS_TOKEN is not set.");
    return c.text("Server misconfigured", 500);
  }

  /**
   * ---------------------------------------------------------------------------
   * LINE Webhook 処理
   * ---------------------------------------------------------------------------
   */
  let to: string | null = null;
  try {
    const bodyText = await c.req.text();

    const signature = c.req.header("x-line-signature") ?? null;
    if (!verifyLineSignature(bodyText, signature, channelSecret)) {
      logger.warn("Invalid LINE signature.");
      return c.text("Invalid signature", 401);
    }

    const payload = parsePayload(bodyText);
    if (!payload) return c.text("Invalid JSON", 400);

    const receivedMessage = getTextMessage(payload);
    const followUserId = getFollowUserId(payload);
    const messageUserId = getFirstMessageEvent(payload)?.source?.userId ?? null;
    const lineUserId = followUserId ?? messageUserId;

    // -----------------------------------------------------------
    // ユーザー取得・登録
    //------------------------------------------------------------
    let user = await getUser(payload);

    if (!user && lineUserId) {
      try {
        const db = await getDb();
        await db
          .insert(users)
          .values({
            id: randomUUID(),
            lineId: lineUserId,
            tenantId: "s-zk",
            currentProjectId: null,
            mode: null,
            role: "user",
          })
          .onConflictDoNothing();
        user = await getUserByLineId(lineUserId);
      } catch (e) {
        logger.error(`User registration failed: ${(e as Error).message}`);
      }
    }

    if (followUserId && !receivedMessage) {
      logger.log(`[INFO] LINE follow event received. userId=${followUserId}`);
      return c.text("ok", 200);
    }

    const isAdmin = user?.role === "admin" || adminIds.includes(user?.lineId ?? "");
    to = getTo(payload);

    logger.log(
      `[INFO] LINE webhook received. userId=${user?.id ?? "N/A"}, message=${receivedMessage ?? "N/A"}`,
    );

    // -----------------------------------------------------------
    // モード切替ハンドラー
    //------------------------------------------------------------
    const isModeSwitched = await handleModeSwitch(
      user,
      receivedMessage,
      channelAccessToken,
      to,
      logger,
      push,
    );
    if (isModeSwitched) {
      return c.text("ok", 200);
    }

    // -----------------------------------------------------------
    // リフレッシュハンドラー    
    //------------------------------------------------------------
    const isRefreshed = await handleRefresh(
      user,
      receivedMessage,
      channelAccessToken,
      to,
      logger,
      push,
    );
    if (isRefreshed) {
      return c.text("ok", 200);
    }

    // -----------------------------------------------------------
    // チャット回数制限チェック
    //------------------------------------------------------------
    if (user?.id && receivedMessage) {
      try {
        const { dayCount, monthCount } = await incrementUserChatRollups(user.id);

        if (!isAdmin && (hasDailyLimit || hasMonthlyLimit)) {
          const reachedDaily = hasDailyLimit && dayCount === dailyLimit;
          const reachedMonthly = hasMonthlyLimit && monthCount === monthlyLimit;

          if (reachedDaily || reachedMonthly) {
            if (to) {
              const parts: string[] = [];
              if (reachedDaily) parts.push("本日のチャット回数が上限に達しました。");
              if (reachedMonthly) parts.push("今月のチャット回数が上限に達しました。");
              await push(to, channelAccessToken, parts.join("\n"));
            }
            return c.text("ok", 200);
          }
        }
      } catch (e) {
        logger.warn(`Failed to update chat stats: ${(e as Error).message}`);
      }
    }

    // -----------------------------------------------------------
    // Responses API Agent 呼び出し
    //------------------------------------------------------------
    const input = [
      `UserInfo: ${user ? JSON.stringify(user, null, 2) : "N/A"}\n`,
      "Message:",
      `${receivedMessage ?? "N/A"}`,
    ].join("\n");

    if (to && input) {
      if (isAdmin) {
        const aiResponse = await callAgent(user, input, logger);
        const replyText = aiResponse.text;

        if (!replyText) {
          if (aiResponse.errorReason === "no_project_root") {
            return c.text("No project root", 200);
          }
          logger.error("Responses API Agent did not return output.");
          return c.text("No message", 200);
        }

        try {
          await push(to, channelAccessToken, replyText);
          logger.log(`Pushed: ${replyText}`);
        } catch (e) {
          // LINE の再送を誘発しないため、Webhook 返信自体は 200 を返す
          logger.error(`Push error: ${(e as Error).message}`);
        }
      } else {
        const replyText = await callInheritanceConsultantAgent({
          userId: user?.id ?? null,
          content: input,
        });

        if (!replyText) {
          logger.error("Inheritance consultant agent did not return output.");
          return c.text("No message", 200);
        }

        try {
          await push(to, channelAccessToken, replyText);
          logger.log(`Pushed: ${replyText}`);
        } catch (e) {
          logger.error(`Push error: ${(e as Error).message}`);
        }
      }
    }

    return c.text("ok", 200);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const errorId = randomUUID();
    logger.error(`Unhandled error in LINE webhook: ${message} (errorId=${errorId})`);
    if (to) {
      try {
        await push(
          to,
          channelAccessToken,
          `エラーが発生しました。しばらく待ってから再度お試しください。（エラーID: ${errorId}）`,
        );
      } catch (pushError) {
        logger.error(`Push error (fallback): ${(pushError as Error).message}`);
      }
    }
    return c.text("ok", 200);
  }
});

app.post("/api/mail", async (c) => {
  // MS Graph subscription validation
  const validationToken = c.req.query("validationToken");
  if (validationToken) {
    return c.text(validationToken, 200, { "Content-Type": "text/plain" });
  }

  const body = await c.req.json().catch(() => null);
  console.log("[/api/mail] Request body:", JSON.stringify(body, null, 2));

  // clientState 検証
  const expectedClientState = process.env.AZURE_GRAPHQL_CLIENT_STATE;
  if (expectedClientState) {
    const allValid = body?.value?.every(
      (n: { clientState?: string }) => n.clientState === expectedClientState,
    );
    if (!allValid) {
      logger.warn("Invalid clientState for /api/mail.");
      return c.text("Unauthorized", 401);
    }
  }

  // メール内容を取得
  const userId = process.env.AZURE_MAIL_USER;
  if (!userId) {
    logger.error("AZURE_MAIL_USER is not set.");
    return c.text("", 202);
  }

  for (const notification of body?.value ?? []) {
    const messageId = notification.resourceData?.id;
    if (!messageId) continue;

    try {
      const message = await fetchMailMessage(userId, messageId);
      const attachments = message.hasAttachments
        ? await fetchAttachments(userId, messageId)
        : [];

      logger.log(`[/api/mail] 件名: ${message.subject}`);
      logger.log(`[/api/mail] 送信者: ${message.from.emailAddress.address}`);
      logger.log(`[/api/mail] 宛先: ${message.toRecipients.map((r) => r.emailAddress.address).join(", ")}`);
      logger.log(`[/api/mail] CC: ${message.ccRecipients.map((r) => r.emailAddress.address).join(", ")}`);
      logger.log(`[/api/mail] 受信日時: ${message.receivedDateTime}`);
      logger.log(`[/api/mail] スレッドID: ${message.conversationId}`);
      logger.log(`[/api/mail] 重要度: ${message.importance}`);
      logger.log(`[/api/mail] 添付ファイル数: ${attachments.length}`);

      await upsertMailMessage(message);
      logger.log(`[/api/mail] メッセージをDBに保存: ${message.id}`);

      for (const attachment of attachments) {
        logger.log(`[/api/mail]   - ${attachment.name} (${attachment.contentType}, ${attachment.size} bytes)`);
        let savedFilePath: string | null = null;
        try {
          const dir = path.join("attachments", message.conversationId);
          fs.mkdirSync(dir, { recursive: true });
          const filePath = path.join(dir, attachment.name);
          const buffer = Buffer.from(attachment.contentBytes, "base64");
          fs.writeFileSync(filePath, buffer);
          savedFilePath = filePath;
          logger.log(`[/api/mail]   保存完了: ${filePath}`);
        } catch (saveErr) {
          logger.error(`[/api/mail]   保存失敗: ${attachment.name}: ${(saveErr as Error).message}`);
        }
        await insertMailAttachment(attachment, message.id, savedFilePath);
        logger.log(`[/api/mail]   添付ファイルをDBに保存: ${attachment.id}`);
      }
      logger.log(`[/api/mail] 本文: ${message.body.content}`);
    } catch (err) {
      logger.error(`Failed to fetch message: ${(err as Error).message}`);
    }
  }

  return c.text("", 202);
});

app.post("/api/slack", async (c) => {
  if (!slackSetup) {
    logger.error("Slack integration is not configured.");
    return c.text("Slack integration not configured", 503);
  }
  const rawBody = await c.req.text();
  return slackSetup.slackReceiver.handle(c, rawBody);
});

export default app;

if (require.main === module) {
  const port = Number(process.env.PORT ?? 3000);
  serve({ fetch: app.fetch, port });
  logger.log(`[INFO] Hono server listening on http://localhost:${port}`);
}