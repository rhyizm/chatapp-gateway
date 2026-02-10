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
import { callUserInitialSetupAgent } from "./lib/ai/callUserInitialSetupAgent";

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

const app = new Hono();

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
            tenantId: null,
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
      const adminIds = (process.env.SYSTEM_ADMIN_IDS ?? "")
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean);
      const isAdmin = adminIds.includes(user.lineId ?? "");
      const dailyLimit = Number(process.env.DAILY_CHAT_LIMIT ?? "0");
      const monthlyLimit = Number(process.env.MONTHLY_CHAT_LIMIT ?? "0");
      const hasDailyLimit = Number.isFinite(dailyLimit) && dailyLimit > 0;
      const hasMonthlyLimit = Number.isFinite(monthlyLimit) && monthlyLimit > 0;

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
    // 初期セットアップ（tenantId 未設定ユーザー）
    //------------------------------------------------------------
    if (user?.id && user.tenantId == null && receivedMessage && to) {
      try {
        const replyText = await callUserInitialSetupAgent({
          userId: user.id,
          content: receivedMessage,
        });

        if (replyText) {
          await push(to, channelAccessToken, replyText);
          logger.log(`Pushed (initial setup): ${replyText}`);
        } else {
          logger.warn("Initial setup agent did not return output.");
        }
      } catch (e) {
        logger.error(`Initial setup agent error: ${(e as Error).message}`);
      }

      return c.text("ok", 200);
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

export default app;

if (require.main === module) {
  const port = Number(process.env.PORT ?? 3000);
  serve({ fetch: app.fetch, port });
  logger.log(`[INFO] Hono server listening on http://localhost:${port}`);
}
