import {
  insertTeamsAttachment,
  upsertTeamsConversationRef,
  upsertTeamsMessage,
} from "../db/teamsMessages";

type TeamsAccount = {
  id?: string;
  name?: string;
  role?: string;
};

type TeamsConversation = {
  id?: string;
  tenantId?: string;
  conversationType?: unknown;
};

type TeamsAttachment = {
  name?: string;
  contentType?: string;
  contentUrl?: string;
  thumbnailUrl?: string;
};

type TeamsEntity = {
  type?: string;
  mentioned?: {
    id?: string;
    name?: string;
  };
};

export type TeamsChannelData = {
  tenant?: { id?: string };
  team?: { id?: string };
  channel?: { id?: string };
};

export type TeamsConversationReference = {
  activityId?: string;
  channelId?: unknown;
  serviceUrl: string;
  conversation: TeamsConversation;
  bot?: TeamsAccount;
  user?: TeamsAccount;
  locale?: string;
};

export type TeamsActivity = {
  id?: string;
  type?: string;
  channelId?: unknown;
  serviceUrl?: string;
  timestamp?: string | Date;
  conversation?: TeamsConversation;
  from?: TeamsAccount;
  recipient?: TeamsAccount;
  text?: string;
  textFormat?: string;
  locale?: string;
  replyToId?: string;
  channelData?: TeamsChannelData;
  entities?: TeamsEntity[];
  attachments?: TeamsAttachment[];
};

function stripHtml(value: string): string {
  return value
    .replace(/<at>.*?<\/at>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

export function getTeamsChannelData(activity: TeamsActivity): TeamsChannelData {
  return activity.channelData ?? {};
}

export function getTeamsMessageText(activity: TeamsActivity): string {
  const text = (activity.text ?? "").trim();
  return activity.textFormat === "xml" || /<[^>]+>/.test(text) ? stripHtml(text) : text;
}

export function getTeamsRootMessageId(activity: TeamsActivity): string {
  return activity.replyToId ?? activity.id ?? activity.conversation?.id ?? "";
}

export function getTeamsConversationReference(activity: TeamsActivity): TeamsConversationReference | null {
  if (!activity.conversation?.id || !activity.serviceUrl) return null;

  return {
    activityId: activity.id,
    channelId: activity.channelId,
    serviceUrl: activity.serviceUrl,
    conversation: activity.conversation,
    bot: activity.recipient,
    user: activity.from,
    locale: activity.locale,
  };
}

export function isTeamsBotMentioned(activity: TeamsActivity): boolean {
  const recipientId = activity.recipient?.id;
  const recipientName = activity.recipient?.name;
  const entities = activity.entities ?? [];

  const hasMentionEntity = entities.some((entity) => {
    return (
      entity.type === "mention" &&
      ((recipientId && entity.mentioned?.id === recipientId) ||
        (recipientName && entity.mentioned?.name === recipientName))
    );
  });

  if (hasMentionEntity) return true;

  const text = activity.text ?? "";
  return Boolean(
    (recipientId && text.includes(recipientId)) ||
      (recipientName && (text.includes(`<at>${recipientName}</at>`) || text.includes(`@${recipientName}`))),
  );
}

export function removeTeamsBotMention(activity: TeamsActivity): string {
  const recipientName = activity.recipient?.name;
  let text = activity.text ?? "";
  if (recipientName) {
    text = text.replace(new RegExp(`<at>${recipientName}</at>`, "gi"), "");
    text = text.replace(new RegExp(`@${recipientName}`, "gi"), "");
  }
  return stripHtml(text);
}

export async function saveTeamsActivity(activity: TeamsActivity): Promise<void> {
  if (activity.type !== "message" || !activity.conversation?.id) return;

  const channelData = getTeamsChannelData(activity);
  const messageId = activity.id ?? `${activity.conversation.id}_${activity.timestamp ?? Date.now()}`;
  const rootMessageId = getTeamsRootMessageId(activity) || messageId;
  const attachments = activity.attachments ?? [];
  const createdDateTime = activity.timestamp ? new Date(activity.timestamp).toISOString() : new Date().toISOString();

  await upsertTeamsMessage({
    id: messageId,
    tenantId: channelData.tenant?.id ?? activity.conversation.tenantId ?? null,
    teamId: channelData.team?.id ?? null,
    channelId: channelData.channel?.id ?? null,
    conversationId: activity.conversation.id,
    messageId,
    rootMessageId,
    replyToId: activity.replyToId ?? null,
    fromUserId: activity.from?.id ?? null,
    fromName: activity.from?.name ?? null,
    recipientId: activity.recipient?.id ?? null,
    recipientName: activity.recipient?.name ?? null,
    text: getTeamsMessageText(activity),
    textFormat: activity.textFormat ?? null,
    locale: activity.locale ?? null,
    serviceUrl: activity.serviceUrl ?? null,
    channelData,
    entities: activity.entities,
    hasAttachments: attachments.length > 0,
    createdDateTime,
  });

  for (const attachment of attachments) {
    const id = attachment.contentUrl ?? `${messageId}_${attachment.name ?? attachment.contentType ?? "attachment"}`;
    await insertTeamsAttachment({
      id,
      messageId,
      name: attachment.name ?? attachment.contentType ?? "attachment",
      contentType: attachment.contentType ?? "application/octet-stream",
      contentUrl: attachment.contentUrl ?? null,
      thumbnailUrl: attachment.thumbnailUrl ?? null,
    });
  }
}

export async function saveTeamsConversationReference(
  activity: TeamsActivity,
  reference = getTeamsConversationReference(activity),
): Promise<void> {
  if (!activity.conversation?.id || !activity.serviceUrl || !reference) return;

  const channelData = getTeamsChannelData(activity);

  await upsertTeamsConversationRef({
    conversationId: activity.conversation.id,
    tenantId: channelData.tenant?.id ?? activity.conversation.tenantId ?? null,
    teamId: channelData.team?.id ?? null,
    channelId: channelData.channel?.id ?? null,
    serviceUrl: activity.serviceUrl,
    botId: activity.recipient?.id ?? null,
    botName: activity.recipient?.name ?? null,
    reference,
  });
}
