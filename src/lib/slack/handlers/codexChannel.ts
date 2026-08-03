import { upsertSlackMessage, insertSlackAttachment } from "../../db/slackMessages";
import { getCodexThreadId, saveCodexThreadId } from "../../db/slackCodexThreads";
import type { ChannelHandler } from "../channelHandlers";
import { normalizeSlackMessageEvent } from "../messageEvents";

// @openai/codex-sdk は ESM only のため dynamic import でロード
async function getCodex() {
  const { Codex } = await import("@openai/codex-sdk");
  return new Codex();
}

export function createCodexChannelHandler(
  projectRoot: string,
  triggerOn: "all" | "mention" = "mention",
): ChannelHandler {
  return async ({ event, eventId, teamId, client, botUserId }) => {
    const message = normalizeSlackMessageEvent(event);
    if (!message) {
      console.log(`[Slack/codex] 保存対象外のメッセージイベントをスキップ: ${eventId}`);
      return;
    }

    // DB 保存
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
    console.log(`[Slack/codex] メッセージをDBに保存: ${eventId}`);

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
      console.log(`[Slack/codex] 添付ファイルをDBに保存: ${file.id} (${file.name})`);
    }

    if (!message.shouldRespond) return;

    const text = message.text.trim();
    if (!text) return;

    if (triggerOn === "mention" && !message.text.includes(`<@${botUserId}>`)) return;

    const isThreadReply = message.threadTs !== undefined;
    const slackThreadTs = message.threadTs ?? message.ts;

    let reply: string;
    const codex = await getCodex();

    if (isThreadReply) {
      const codexThreadId = await getCodexThreadId(message.channelId, slackThreadTs);

      if (codexThreadId) {
        console.log(`[Slack/codex] Codex スレッド再開: ${codexThreadId}`);
        const thread = codex.resumeThread(codexThreadId, { workingDirectory: projectRoot });
        const turn = await thread.run(text);
        reply = turn.finalResponse;
      } else {
        console.warn(`[Slack/codex] Codex スレッドが見つからないため新規作成: slackThreadTs=${slackThreadTs}`);
        const thread = codex.startThread({ workingDirectory: projectRoot });
        const turn = await thread.run(text);
        reply = turn.finalResponse;
        const codexId = thread.id;
        if (codexId) {
          await saveCodexThreadId(message.channelId, slackThreadTs, codexId);
        }
      }
    } else {
      console.log(`[Slack/codex] Codex 新規スレッド開始 projectRoot=${projectRoot}`);
      const thread = codex.startThread({ workingDirectory: projectRoot });
      const turn = await thread.run(text);
      reply = turn.finalResponse;
      const codexId = thread.id;
      if (codexId) {
        await saveCodexThreadId(message.channelId, slackThreadTs, codexId);
        console.log(`[Slack/codex] Codex スレッドID保存: ${codexId} → slackThreadTs=${slackThreadTs}`);
      }
    }

    await client.chat.postMessage({
      channel: message.channelId,
      text: reply,
      thread_ts: slackThreadTs,
    });
    console.log(`[Slack/codex] 返信送信完了`);
  };
}
