export type SlackFile = {
  id: string;
  name: string;
  mimetype: string;
  size: number;
  url_private: string;
  permalink?: string;
};

export type SlackMessageContent = {
  user?: string;
  text?: string;
  ts?: string;
  client_msg_id?: string;
  thread_ts?: string;
  parent_user_id?: string;
  blocks?: unknown[];
  files?: SlackFile[];
  bot_profile?: {
    user_id?: string;
  };
};

export type SlackMessageEvent = SlackMessageContent & {
  type: string;
  subtype?: string;
  event_ts: string;
  channel: string;
  channel_type: string;
  message?: SlackMessageContent;
  previous_message?: SlackMessageContent;
};

export type NormalizedSlackMessage = {
  channelId: string;
  channelType: string;
  userId: string;
  text: string;
  ts: string;
  eventTs: string;
  clientMsgId?: string;
  subtype?: string;
  threadTs?: string;
  parentUserId?: string;
  blocks?: unknown[];
  files: SlackFile[];
  shouldRespond: boolean;
};

function userIdFromMessage(message: SlackMessageContent): string | undefined {
  return message.user ?? message.bot_profile?.user_id;
}

export function normalizeSlackMessageEvent(event: SlackMessageEvent): NormalizedSlackMessage | null {
  if (event.subtype === "message_deleted") {
    return null;
  }

  const source = event.subtype === "message_changed" && event.message ? event.message : event;
  const userId = userIdFromMessage(source);
  const ts = source.ts ?? event.ts;

  if (!userId || !ts) {
    return null;
  }

  return {
    channelId: event.channel,
    channelType: event.channel_type,
    userId,
    text: source.text ?? "",
    ts,
    eventTs: event.event_ts,
    clientMsgId: source.client_msg_id,
    subtype: event.subtype,
    threadTs: source.thread_ts,
    parentUserId: source.parent_user_id,
    blocks: source.blocks,
    files: source.files ?? [],
    shouldRespond: event.subtype !== "message_changed",
  };
}
