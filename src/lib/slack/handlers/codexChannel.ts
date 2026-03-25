import { upsertSlackMessage, insertSlackAttachment } from "../../db/slackMessages";
import { getCodexThreadId, saveCodexThreadId } from "../../db/slackCodexThreads";
import type { ChannelHandler } from "../channelHandlers";

// @openai/codex-sdk は ESM only のため dynamic import でロード
async function getCodex() {
  const { Codex } = await import("@openai/codex-sdk");
  return new Codex();
}

export function createCodexChannelHandler(
  projectRoot: string,
  triggerOn: "all" | "mention" = "all",
): ChannelHandler {
  return async ({ event, eventId, teamId, client, botUserId }) => {
    // DB 保存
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
    console.log(`[Slack/codex] メッセージをDBに保存: ${eventId}`);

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
      console.log(`[Slack/codex] 添付ファイルをDBに保存: ${file.id} (${file.name})`);
    }

    const text = event.text?.trim();
    if (!text) return;

    if (triggerOn === "mention" && !event.text?.includes(`<@${botUserId}>`)) return;

    const isThreadReply = event.thread_ts !== undefined;
    const slackThreadTs = event.thread_ts ?? event.ts;

    let reply: string;
    const codex = await getCodex();

    if (isThreadReply) {
      const codexThreadId = await getCodexThreadId(event.channel, slackThreadTs);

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
          await saveCodexThreadId(event.channel, slackThreadTs, codexId);
        }
      }
    } else {
      console.log(`[Slack/codex] Codex 新規スレッド開始 projectRoot=${projectRoot}`);
      const thread = codex.startThread({ workingDirectory: projectRoot });
      const turn = await thread.run(text);
      reply = turn.finalResponse;
      const codexId = thread.id;
      if (codexId) {
        await saveCodexThreadId(event.channel, slackThreadTs, codexId);
        console.log(`[Slack/codex] Codex スレッドID保存: ${codexId} → slackThreadTs=${slackThreadTs}`);
      }
    }

    await client.chat.postMessage({
      channel: event.channel,
      text: reply,
      thread_ts: slackThreadTs,
    });
    console.log(`[Slack/codex] 返信送信完了`);
  };
}
