import { Hono } from "hono";
import { randomUUID } from "node:crypto";
import { getFirstMessageEvent, getTo, push } from "../lib/line";
import {
  callAgent,
  getFollowUserId,
  getTextMessage,
  getUser,
  handleModeSwitch,
  handleRefresh,
  parsePayload,
  verifyLineSignature,
} from "../lib/utils/lineWebhook";
import { incrementUserChatRollups } from "../lib/db/userChatRollups";
import { upsertLineMessage } from "../lib/db/lineMessages";
import getDb from "../lib/db/client";
import { users } from "../lib/db/schema";
import { getUserByLineId } from "../lib/db/users";
import { callChatAgent } from "../lib/ai/callChatAgent";
import { logger } from "../lib/logger";
import type { LineEvent } from "../types/line";

const parseAdminIds = (value: string | undefined): string[] =>
  (value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

function getLineSourceId(source: LineEvent["source"]): string | null {
  if (!source) return null;
  if (source.type === "group") return source.groupId ?? null;
  if (source.type === "room") return source.roomId ?? null;
  return source.userId ?? null;
}

export const lineRouter = new Hono();

lineRouter.post("/", async (c) => {
  const channelSecret = process.env.LINE_CHANNEL_SECRET;
  const channelAccessToken = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  const adminIds = parseAdminIds(process.env.LINE_ADMIN_IDS);
  const dailyLimit = Number(process.env.DAILY_CHAT_LIMIT ?? "0");
  const monthlyLimit = Number(process.env.MONTHLY_CHAT_LIMIT ?? "0");
  const hasDailyLimit = Number.isFinite(dailyLimit) && dailyLimit > 0;
  const hasMonthlyLimit = Number.isFinite(monthlyLimit) && monthlyLimit > 0;

  if (!channelSecret || !channelAccessToken) {
    logger.error("LINE_CHANNEL_SECRET / LINE_CHANNEL_ACCESS_TOKEN is not set.");
    return c.text("Server misconfigured", 500);
  }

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

    // ユーザー取得・登録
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

    const messageEvent = getFirstMessageEvent(payload);
    if (messageEvent?.message) {
      try {
        await upsertLineMessage({
          id: messageEvent.message.id ?? randomUUID(),
          userId: user?.id ?? null,
          lineUserId: messageEvent.source?.userId ?? null,
          replyToken: messageEvent.replyToken ?? null,
          messageType: messageEvent.message.type ?? "unknown",
          text: messageEvent.message.type === "text" ? messageEvent.message.text ?? "" : "",
          sourceType: messageEvent.source?.type ?? null,
          sourceId: getLineSourceId(messageEvent.source),
          timestamp: messageEvent.timestamp ?? null,
          rawEvent: messageEvent,
        });
      } catch (e) {
        logger.warn(`Failed to save LINE message: ${(e as Error).message}`);
      }
    }

    const isAdmin = user?.role === "admin" || adminIds.includes(user?.lineId ?? "");
    to = getTo(payload);

    logger.log(
      `[INFO] LINE webhook received. userId=${user?.id ?? "N/A"}, message=${receivedMessage ?? "N/A"}`,
    );

    // モード切替
    const isModeSwitched = await handleModeSwitch(
      user,
      receivedMessage,
      channelAccessToken,
      to,
      logger,
      push,
    );
    if (isModeSwitched) return c.text("ok", 200);

    // リフレッシュ
    const isRefreshed = await handleRefresh(
      user,
      receivedMessage,
      channelAccessToken,
      to,
      logger,
      push,
    );
    if (isRefreshed) return c.text("ok", 200);

    // チャット回数制限チェック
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

    // Agent 呼び出し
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
        const replyText = await callChatAgent({
          userId: user?.id ?? null,
          content: input,
        });

        if (!replyText) {
          logger.error("Chat agent did not return output.");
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
