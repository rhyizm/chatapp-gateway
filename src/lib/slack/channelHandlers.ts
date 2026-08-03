import type { webApi } from "@slack/bolt";
type WebClient = webApi.WebClient;
import { upsertSlackMessage, insertSlackAttachment } from "../db/slackMessages";
import { callDocumentRetrievalAgent } from "../ai/callDocumentRetrievalAgent";
import { callSlackRegulationAgent } from "../ai/callSlackRegulationAgent";
import { createCodexChannelHandler } from "./handlers/codexChannel";
import { projectConfigs } from "../../config/projects";
import { normalizeSlackMessageEvent, type SlackMessageEvent } from "./messageEvents";

export type { SlackMessageEvent };

export type ChannelHandlerArgs = {
  event: SlackMessageEvent;
  eventId: string;
  teamId: string;
  client: WebClient;
  botUserId: string;
};

export type ChannelHandler = (args: ChannelHandlerArgs) => Promise<void>;

type MentionAgent = (params: {
  threadMessages: Array<{ user: string; text: string }>;
  userMessage: string;
}) => Promise<string>;

function createMentionAgentHandler(agent: MentionAgent): ChannelHandler {
  return async ({ event, eventId, teamId, client, botUserId }) => {
    const message = normalizeSlackMessageEvent(event);
    if (!message) {
      console.log(`[Slack] 保存対象外のメッセージイベントをスキップ: ${eventId}`);
      return;
    }

    // DB 保存（全メッセージ）
    await upsertSlackMessage({
      eventId,
      teamId,
      channelId: message.channelId,
      channelType: message.channelType,
      userId: message.userId,
      text: message.text,
      ts: message.ts,
      eventTs: message.eventTs,
      clientMsgId: message.clientMsgId,
      subtype: message.subtype,
      threadTs: message.threadTs,
      parentUserId: message.parentUserId,
      blocks: message.blocks,
      hasFiles: message.files.length > 0,
    });
    console.log(`[Slack] メッセージをDBに保存: ${eventId}`);

    for (const file of message.files) {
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
    if (!message.shouldRespond || !botUserId || !message.text.includes(`<@${botUserId}>`)) return;

    const userMessage = message.text.replace(/<@[A-Z0-9]+>/g, "").trim();

    let threadMessages: Array<{ user: string; text: string }> = [];
    if (message.threadTs) {
      try {
        const result = await client.conversations.replies({
          channel: message.channelId,
          ts: message.threadTs,
        });
        threadMessages = (result.messages ?? [])
          .filter((m) => m.text && m.user)
          .map((m) => ({ user: m.user!, text: m.text! }));
      } catch (err) {
        console.error("[Slack] スレッド取得エラー:", (err as Error).message);
      }
    }

    try {
      const reply = await agent({ threadMessages, userMessage });
      const threadTs = message.threadTs ?? message.ts;
      const postResult = await client.chat.postMessage({
        channel: message.channelId,
        text: reply,
        thread_ts: threadTs,
      });

      if (postResult.ok && postResult.ts) {
        await upsertSlackMessage({
          eventId: `${message.channelId}_${postResult.ts}`,
          teamId,
          channelId: message.channelId,
          channelType: message.channelType,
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
        channel: message.channelId,
        text: "エラーが発生しました。しばらくしてから再度お試しください。",
        thread_ts: message.threadTs ?? message.ts,
      }).catch(() => {});
    }
  };
}

const defaultHandler = createMentionAgentHandler(callDocumentRetrievalAgent);
const regulationHandler = createMentionAgentHandler(callSlackRegulationAgent);

function buildChannelHandlers(): Record<string, ChannelHandler> {
  const handlers: Record<string, ChannelHandler> = {};
  for (const config of projectConfigs) {
    if (!config.slackChannelId) continue;

    if (config.type === "codex") {
      handlers[config.slackChannelId] = createCodexChannelHandler(config.projectRoot, config.triggerOn);
    } else if (config.type === "regulation") {
      handlers[config.slackChannelId] = regulationHandler;
    }
  }
  return handlers;
}

const channelHandlers = buildChannelHandlers();

export function getChannelHandler(channelId: string): ChannelHandler {
  return channelHandlers[channelId] ?? defaultHandler;
}
