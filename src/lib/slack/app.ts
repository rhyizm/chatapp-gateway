import { App } from "@slack/bolt";
import { HonoReceiver } from "./receiver";
import { upsertSlackMessage, insertSlackAttachment } from "../db/slackMessages";
import { callSlackThreadAgent } from "../ai/callSlackThreadAgent";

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
  slackApp.message(async ({ body }) => {
    console.log("[Slack] 受信 body:", JSON.stringify(body, null, 2));

    const event = body.event as {
      type: string;
      user: string;
      text?: string;
      ts: string;
      event_ts: string;
      client_msg_id?: string;
      subtype?: string;
      thread_ts?: string;
      parent_user_id?: string;
      channel: string;
      channel_type: string;
      blocks?: unknown[];
      files?: Array<{
        id: string;
        name: string;
        mimetype: string;
        size: number;
        url_private: string;
        permalink?: string;
      }>;
    };

    try {
      await upsertSlackMessage({
        eventId: body.event_id as string,
        teamId: body.team_id as string,
        channelId: event.channel,
        channelType: event.channel_type,
        userId: event.user,
        text: event.text ?? "",
        ts: event.ts,
        eventTs: event.event_ts,
        clientMsgId: event.client_msg_id,
        subtype: event.subtype,
        threadTs: event.thread_ts,
        parentUserId: event.parent_user_id,
        blocks: event.blocks,
        hasFiles: Array.isArray(event.files) && event.files.length > 0,
      });
      console.log(`[Slack] メッセージをDBに保存: ${body.event_id}`);

      for (const file of event.files ?? []) {
        await insertSlackAttachment({
          id: file.id,
          messageId: body.event_id as string,
          name: file.name,
          contentType: file.mimetype,
          size: file.size,
          urlPrivate: file.url_private,
          permalink: file.permalink,
        });
        console.log(`[Slack] 添付ファイルをDBに保存: ${file.id} (${file.name})`);
      }
    } catch (err) {
      console.error("[Slack] DB保存失敗:", (err as Error).message);
    }
  });

  // ── app_mention ハンドラー ────────────────────────────────────
  slackApp.event("app_mention", async ({ event, client, body }) => {
    // メンション部分を除いたテキストをユーザーメッセージとして使う
    const userMessage = event.text.replace(/<@[A-Z0-9]+>/g, "").trim();
    const teamId = (body as { team_id?: string }).team_id ?? "";
    const botUserId = (body as { authorizations?: Array<{ user_id: string }> })
      .authorizations?.[0]?.user_id ?? "";

    // スレッド履歴を取得（スレッド内メンションの場合のみ）
    let threadMessages: Array<{ user: string; text: string }> = [];
    if (event.thread_ts) {
      try {
        const result = await client.conversations.replies({
          channel: event.channel,
          ts: event.thread_ts,
        });
        threadMessages = (result.messages ?? [])
          .filter((m) => m.text && m.user)
          .map((m) => ({ user: m.user!, text: m.text! }));
      } catch (err) {
        console.error("[Slack] スレッド取得エラー:", (err as Error).message);
      }
    }

    try {
      const reply = await callSlackThreadAgent({ threadMessages, userMessage });
      const threadTs = event.thread_ts ?? event.ts;
      const postResult = await client.chat.postMessage({
        channel: event.channel,
        text: reply,
        thread_ts: threadTs,
      });

      // ボット自身の返信を DB に保存
      if (postResult.ok && postResult.ts) {
        await upsertSlackMessage({
          eventId: `${event.channel}_${postResult.ts}`,
          teamId,
          channelId: event.channel,
          channelType: (event as { channel_type?: string }).channel_type ?? "channel",
          userId: botUserId,
          text: reply,
          ts: postResult.ts,
          eventTs: postResult.ts,
          subtype: "bot_message",
          threadTs,
          hasFiles: false,
        });
      }
    } catch (err) {
      console.error("[Slack] AI エラー:", (err as Error).message);
      await client.chat.postMessage({
        channel: event.channel,
        text: "エラーが発生しました。しばらくしてから再度お試しください。",
        thread_ts: event.thread_ts ?? event.ts,
      }).catch(() => {});
    }
  });

  return { slackApp, slackReceiver };
}

