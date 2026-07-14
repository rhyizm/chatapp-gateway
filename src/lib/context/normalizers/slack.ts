import { eq } from "drizzle-orm";
import getDb from "../../db/client";
import { slackAttachments, slackMessages } from "../../db/schema";
import type { ChannelNormalizer, NormalizedAttachment, NormalizedResult } from "./types";

type SlackMessageRow = typeof slackMessages.$inferSelect;
type SlackAttachmentRow = typeof slackAttachments.$inferSelect;

/** Slack の ts ("1720000000.000100") を ISO 8601 に変換する。 */
export function slackTsToIso(ts: string): string {
  const seconds = Number.parseFloat(ts);
  if (Number.isNaN(seconds)) return new Date(0).toISOString();
  return new Date(seconds * 1000).toISOString();
}

/**
 * Slack raw row を中間表現へ変換する（純関数）。
 * channel(space) と thread の 2 階層を生成する (issues/04 §6.3)。
 */
export function mapSlackMessage(row: SlackMessageRow, attachments: SlackAttachmentRow[] = []): NormalizedResult {
  const threadTs = row.threadTs ?? row.ts;
  const channelExternalId = `${row.teamId}:${row.channelId}`;

  const normalizedAttachments: NormalizedAttachment[] = attachments.map((att) => ({
    externalAttachmentId: att.id,
    filename: att.name,
    mimeType: att.contentType,
    sizeBytes: att.size,
    storagePath: att.filePath,
    rawSourceTable: "slack_attachments",
    rawSourceId: att.id,
  }));

  return {
    channelType: "slack",
    parentConversation: {
      channelType: "slack",
      conversationType: "slack_channel",
      level: "space",
      externalId: channelExternalId,
      externalWorkspaceId: row.teamId,
    },
    conversation: {
      channelType: "slack",
      conversationType: "slack_thread",
      level: "thread",
      externalId: `${channelExternalId}:${threadTs}`,
      externalWorkspaceId: row.teamId,
    },
    message: {
      externalMessageId: row.ts,
      externalThreadId: threadTs,
      parentExternalMessageId: row.threadTs && row.threadTs !== row.ts ? row.threadTs : null,
      text: row.text,
      sentAt: slackTsToIso(row.ts),
      receivedAt: row.createdAt,
    },
    attachments: normalizedAttachments,
    actor: {
      channelType: "slack",
      externalUserId: row.userId,
      externalWorkspaceId: row.teamId,
    },
    rawSourceTable: "slack_messages",
    rawSourceId: row.id,
  };
}

export const slackNormalizer: ChannelNormalizer = {
  channelType: "slack",
  async buildNormalized(rawSourceId: string): Promise<NormalizedResult | null> {
    const db = await getDb();
    const [row] = await db.select().from(slackMessages).where(eq(slackMessages.id, rawSourceId)).limit(1);
    if (!row) return null;
    const attachments = row.hasFiles
      ? await db.select().from(slackAttachments).where(eq(slackAttachments.messageId, row.id))
      : [];
    return mapSlackMessage(row, attachments);
  },
};
