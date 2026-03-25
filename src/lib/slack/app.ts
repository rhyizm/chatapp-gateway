import { App } from "@slack/bolt";
import { HonoReceiver } from "./receiver";
import { getChannelHandler, type SlackMessageEvent } from "./channelHandlers";

/**
 * Bolt App と HonoReceiver を生成して返す。
 * 環境変数のロード後に呼び出すこと（index.ts で loadLocalSettingsEnv() の後に実行）。
 * SLACK_BOT_TOKEN / SLACK_SIGNING_SECRET が未設定の場合は null を返す。
 */
export function createSlackApp(): { slackApp: App; slackReceiver: HonoReceiver } | null {
  const token = process.env.SLACK_BOT_TOKEN;
  const signingSecret = process.env.SLACK_SIGNING_SECRET;

  if (!token || !signingSecret) {
    console.warn("[Slack] SLACK_BOT_TOKEN または SLACK_SIGNING_SECRET が未設定のため Slack 連携を無効化します。");
    return null;
  }

  const slackReceiver = new HonoReceiver(signingSecret);

  const slackApp = new App({
    token,
    receiver: slackReceiver,
  });

  // ── グローバルエラーハンドラー（unhandled rejection 防止）──
  slackApp.error(async (error) => {
    console.error("[Slack] Bolt error:", error);
  });

  // ── メッセージハンドラー ───────────────────────────────────
  slackApp.message(async ({ body, client }) => {
    console.log("[Slack] 受信 body:", JSON.stringify(body, null, 2));

    const event = body.event as SlackMessageEvent;
    const botUserId = (body as { authorizations?: Array<{ user_id: string }> })
      .authorizations?.[0]?.user_id ?? "";
    const handler = getChannelHandler(event.channel);

    try {
      await handler({
        event,
        eventId: body.event_id as string,
        teamId: body.team_id as string,
        client,
        botUserId,
      });
    } catch (err) {
      console.error("[Slack] メッセージ処理失敗:", (err as Error).message);
    }
  });

  return { slackApp, slackReceiver };
}
