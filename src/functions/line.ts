import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { randomUUID } from "node:crypto";
import { getTo, push } from "../lib/line";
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

export async function line(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const channelSecret = process.env.LINE_CHANNEL_SECRET;
  const channelAccessToken = process.env.LINE_CHANNEL_ACCESS_TOKEN;

  if (!channelSecret || !channelAccessToken) {
    context.error("LINE_CHANNEL_SECRET / LINE_CHANNEL_ACCESS_TOKEN is not set.");
    return { status: 500, body: "Server misconfigured" };
  }

  let to: string | null = null;
  try {
    const bodyText = await request.text();

    const signature = request.headers.get("x-line-signature");
    if (!verifyLineSignature(bodyText, signature, channelSecret)) {
      context.warn("Invalid LINE signature.");
      return { status: 401, body: "Invalid signature" };
    }

    const payload = parsePayload(bodyText);
    if (!payload) return { status: 400, body: "Invalid JSON" };

    const receivedMessage = getTextMessage(payload);
    const followUserId = getFollowUserId(payload);
    if (followUserId && !receivedMessage) {
      context.log(`[INFO] LINE follow event received. userId=${followUserId}`);
      try {
        await push(followUserId, channelAccessToken, "友だち追加ありがとうございます。メッセージを送ってください。");
      } catch (e) {
        context.error(`Push error (follow): ${(e as Error).message}`);
      }
      return { status: 200, body: "ok" };
    }

    const user = await getUser(payload);
    to = getTo(payload);

    context.log(
      `[INFO] LINE webhook received. userId=${user?.id ?? "N/A"}, message=${receivedMessage ?? "N/A"}`,
    );

    const logger = {
      log: (message: string) => context.log(message),
      warn: (message: string) => context.warn(message),
      error: (message: string) => context.error(message),
    };

    const isModeSwitched = await handleModeSwitch(
      user,
      receivedMessage,
      channelAccessToken,
      to,
      logger,
      push,
    );
    if (isModeSwitched) {
      return { status: 200, body: "ok" };
    }

    const isRefreshed = await handleRefresh(
      user,
      receivedMessage,
      channelAccessToken,
      to,
      logger,
      push,
    );
    if (isRefreshed) {
      return { status: 200, body: "ok" };
    }

    const input = [
      `UserInfo: ${user ? JSON.stringify(user, null, 2) : "N/A"}\n`,
      "Message:",
      `${receivedMessage ?? "N/A"}`,
    ].join("\n");

    if (to && input) {
      const replyResult = await callAgent(user, input, logger);
      const replyText = replyResult.text;

      if (!replyText) {
        if (replyResult.errorReason === "no_project_root") {
          return { status: 200, body: "No project root" };
        }
        context.error("Responses API Agent did not return output.");
        return { status: 200, body: "No message" };
      }

      try {
        await push(to, channelAccessToken, replyText);
        context.log(`Pushed: ${replyText}`);
      } catch (e) {
        // LINE の再送を誘発しないため、Webhook 返信自体は 200 を返す
        context.error(`Push error: ${(e as Error).message}`);
      }
    }

    return { status: 200, body: "ok" };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const errorId = randomUUID();
    context.error(`Unhandled error in LINE webhook: ${message} (errorId=${errorId})`);
    if (to) {
      try {
        await push(
          to,
          channelAccessToken,
          `エラーが発生しました。しばらく待ってから再度お試しください。（エラーID: ${errorId}）`,
        );
      } catch (pushError) {
        context.error(`Push error (fallback): ${(pushError as Error).message}`);
      }
    }
    return { status: 200, body: "ok" };
  }
}

app.http("line", {
  methods: ["POST"],
  authLevel: "anonymous",
  handler: line,
});
