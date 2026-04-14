import type { Activity } from "@microsoft/agents-activity";
import {
  insertTeamsAttachment,
  upsertTeamsConversationRef,
  upsertTeamsMessage,
} from "../db/teamsMessages";

type TeamsChannelData = {
  tenant?: { id?: string };
  team?: { id?: string };
  channel?: { id?: string };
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

export function getTeamsChannelData(activity: Activity): TeamsChannelData {
  return ((activity as unknown as { channelData?: TeamsChannelData }).channelData ?? {}) as TeamsChannelData;
}

export function getTeamsMessageText(activity: Activity): string {
  const text = (activity.text ?? "").trim();
  return activity.textFormat === "xml" || /<[^>]+>/.test(text) ? stripHtml(text) : text;
}

export function getTeamsRootMessageId(activity: Activity): string {
  return activity.replyToId ?? activity.id ?? activity.conversation?.id ?? "";
}

export function isTeamsBotMentioned(activity: Activity): boolean {
  const recipientId = activity.recipient?.id;
  const recipientName = activity.recipient?.name;
  const entities = activity.entities ?? [];

  const hasMentionEntity = entities.some((entity) => {
    const mention = entity as { type?: string; mentioned?: { id?: string; name?: string } };
    return (
      mention.type === "mention" &&
      ((recipientId && mention.mentioned?.id === recipientId) ||
        (recipientName && mention.mentioned?.name === recipientName))
    );
  });

  if (hasMentionEntity) return true;

  const text = activity.text ?? "";
  return Boolean(
    (recipientId && text.includes(recipientId)) ||
      (recipientName && (text.includes(`<at>${recipientName}</at>`) || text.includes(`@${recipientName}`))),
  );
}

export function removeTeamsBotMention(activity: Activity): string {
  const recipientName = activity.recipient?.name;
  let text = activity.text ?? "";
  if (recipientName) {
    text = text.replace(new RegExp(`<at>${recipientName}</at>`, "gi"), "");
    text = text.replace(new RegExp(`@${recipientName}`, "gi"), "");
  }
  return stripHtml(text);
}

export async function saveTeamsActivity(activity: Activity): Promise<void> {
  if (activity.type !== "message" || !activity.conversation?.id) return;

  const channelData = getTeamsChannelData(activity);
  const messageId = activity.id ?? `${activity.conversation.id}_${activity.timestamp ?? Date.now()}`;
  const rootMessageId = getTeamsRootMessageId(activity) || messageId;
  const attachments = activity.attachments ?? [];

  await upsertTeamsMessage({
    id: messageId,
    tenantId: channelData.tenant?.id ?? null,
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
    createdDateTime: activity.timestamp ? new Date(activity.timestamp).toISOString() : new Date().toISOString(),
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

export async function saveTeamsConversationReference(activity: Activity): Promise<void> {
  if (!activity.conversation?.id || !activity.serviceUrl) return;

  const channelData = getTeamsChannelData(activity);
  const reference =
    typeof activity.getConversationReference === "function"
      ? activity.getConversationReference()
      : {
          activityId: activity.id,
          channelId: activity.channelId,
          serviceUrl: activity.serviceUrl,
          conversation: activity.conversation,
          bot: activity.recipient,
          user: activity.from,
        };

  await upsertTeamsConversationRef({
    conversationId: activity.conversation.id,
    tenantId: channelData.tenant?.id ?? null,
    teamId: channelData.team?.id ?? null,
    channelId: channelData.channel?.id ?? null,
    serviceUrl: activity.serviceUrl,
    botId: activity.recipient?.id ?? null,
    botName: activity.recipient?.name ?? null,
    reference,
  });
}
