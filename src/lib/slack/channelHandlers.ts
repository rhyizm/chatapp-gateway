import type { webApi } from "@slack/bolt";
type WebClient = webApi.WebClient;
import { upsertSlackMessage, insertSlackAttachment } from "../db/slackMessages";
import { callSlackThreadAgent } from "../ai/callSlackThreadAgent";
import { callDocumentRetrievalAgent } from "../ai/callDocumentRetrievalAgent";
import { createCodexChannelHandler } from "./handlers/codexChannel";
import { slackChannelConfigs } from "../../config/slackChannels";

export type SlackMessageEvent = {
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

export type ChannelHandlerArgs = {
  event: SlackMessageEvent;
  eventId: string;
  teamId: string;
  client: WebClient;
  botUserId: string;
};

export type ChannelHandler = (args: ChannelHandlerArgs) => Promise<void>;

const defaultHandler: ChannelHandler = async ({ event, eventId, teamId, client, botUserId }) => {
  // DB 保存（全メッセージ）
  await upsertSlackMessage({
    eventId,
    teamId,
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
  console.log(`[Slack] メッセージをDBに保存: ${eventId}`);

  for (const file of event.files ?? []) {
    await insertSlackAttachment({
      id: file.id,
      messageId: eventId,
      name: file.name,
      contentType: file.mimetype,
      size: file.size,
      urlPrivate: file.url_private,
      permalink: file.permalink,
    });
    console.log(`[Slack] 添付ファイルをDBに保存: ${file.id} (${file.name})`);
  }

  // @メンションが含まれる場合のみ AI 返信
  if (!botUserId || !event.text?.includes(`<@${botUserId}>`)) return;

  const userMessage = event.text.replace(/<@[A-Z0-9]+>/g, "").trim();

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
    const reply = await callDocumentRetrievalAgent({ threadMessages, userMessage });
    const threadTs = event.thread_ts ?? event.ts;
    const postResult = await client.chat.postMessage({
      channel: event.channel,
      text: reply,
      thread_ts: threadTs,
    });

    if (postResult.ok && postResult.ts) {
      await upsertSlackMessage({
        eventId: `${event.channel}_${postResult.ts}`,
        teamId,
        channelId: event.channel,
        channelType: event.channel_type,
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
};

function buildChannelHandlers(): Record<string, ChannelHandler> {
  const handlers: Record<string, ChannelHandler> = {};
  for (const [channelId, config] of Object.entries(slackChannelConfigs)) {
    if (config.type === "codex") {
      handlers[channelId] = createCodexChannelHandler(config.projectRoot, config.triggerOn);
    }
  }
  return handlers;
}

const channelHandlers = buildChannelHandlers();

export function getChannelHandler(channelId: string): ChannelHandler {
  return channelHandlers[channelId] ?? defaultHandler;
}
