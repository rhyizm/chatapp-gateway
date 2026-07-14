import { eq } from "drizzle-orm";
import getDb from "../../db/client";
import { teamsAttachments, teamsMessages } from "../../db/schema";
import { stripHtml } from "./outlookBodyCleaner";
import type { ChannelNormalizer, NormalizedAttachment, NormalizedResult } from "./types";

type TeamsMessageRow = typeof teamsMessages.$inferSelect;
type TeamsAttachmentRow = typeof teamsAttachments.$inferSelect;

/**
 * Teams raw row を中間表現へ変換する（純関数）。
 * channel(space) と post thread の 2 階層を生成する (issues/04 §6.2)。
 * teamId / channelId が無い 1:1 チャットは conversationId を space の外部 ID として使う。
 */
export function mapTeamsMessage(row: TeamsMessageRow, attachments: TeamsAttachmentRow[] = []): NormalizedResult {
  const spaceExternalId = row.teamId && row.channelId ? `${row.teamId}:${row.channelId}` : row.conversationId;
  const rootId = row.rootMessageId || row.messageId;
  const isHtml = row.textFormat != null && /html|xml/i.test(row.textFormat);

  const normalizedAttachments: NormalizedAttachment[] = attachments.map((att) => ({
    externalAttachmentId: att.id,
    filename: att.name,
    mimeType: att.contentType,
    storagePath: att.filePath,
    rawSourceTable: "teams_attachments",
    rawSourceId: att.id,
  }));

  return {
    channelType: "teams",
    parentConversation: {
      channelType: "teams",
      conversationType: "teams_channel",
      level: "space",
      externalId: spaceExternalId,
      externalTenantId: row.tenantId,
    },
    conversation: {
      channelType: "teams",
      conversationType: "teams_post_thread",
      level: "thread",
      externalId: `${spaceExternalId}:${rootId}`,
      externalTenantId: row.tenantId,
    },
    message: {
      externalMessageId: row.messageId,
      externalThreadId: rootId,
      parentExternalMessageId: row.replyToId ?? (rootId !== row.messageId ? rootId : null),
      text: isHtml ? stripHtml(row.text) : row.text,
      html: isHtml ? row.text : null,
      sentAt: row.createdDateTime ?? row.createdAt,
      receivedAt: row.createdAt,
    },
    attachments: normalizedAttachments,
    actor: row.fromUserId || row.fromName
      ? {
          channelType: "teams",
          externalUserId: row.fromUserId,
          externalTenantId: row.tenantId,
          displayName: row.fromName,
        }
      : null,
    rawSourceTable: "teams_messages",
    rawSourceId: row.id,
  };
}

export const teamsNormalizer: ChannelNormalizer = {
  channelType: "teams",
  async buildNormalized(rawSourceId: string): Promise<NormalizedResult | null> {
    const db = await getDb();
    const [row] = await db.select().from(teamsMessages).where(eq(teamsMessages.id, rawSourceId)).limit(1);
    if (!row) return null;
    const attachments = row.hasAttachments
      ? await db.select().from(teamsAttachments).where(eq(teamsAttachments.messageId, row.id))
      : [];
    return mapTeamsMessage(row, attachments);
  },
};
