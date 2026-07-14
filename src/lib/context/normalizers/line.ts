import { eq } from "drizzle-orm";
import getDb from "../../db/client";
import { lineMessages } from "../../db/schema";
import type { ConversationType } from "../types";
import type { ChannelNormalizer, NormalizedResult } from "./types";

type LineMessageRow = typeof lineMessages.$inferSelect;

function lineConversationType(sourceType: string | null): ConversationType {
  switch (sourceType) {
    case "group":
      return "line_group";
    case "room":
      return "line_room";
    default:
      return "line_user_chat";
  }
}

/**
 * LINE raw row を中間表現へ変換する（純関数）。
 * MVP では 1 階層 (level=space) で扱う (issues/04 §6.4)。
 */
export function mapLineMessage(row: LineMessageRow): NormalizedResult {
  const externalId = row.sourceId ?? row.lineUserId ?? "unknown";

  return {
    channelType: "line",
    parentConversation: null,
    conversation: {
      channelType: "line",
      conversationType: lineConversationType(row.sourceType),
      level: "space",
      externalId,
    },
    message: {
      externalMessageId: row.id,
      text: row.text,
      sentAt: row.timestamp != null ? new Date(row.timestamp).toISOString() : row.createdAt,
      receivedAt: row.createdAt,
    },
    attachments: [],
    actor: row.lineUserId
      ? {
          channelType: "line",
          externalUserId: row.lineUserId,
        }
      : null,
    rawSourceTable: "line_messages",
    rawSourceId: row.id,
  };
}

export const lineNormalizer: ChannelNormalizer = {
  channelType: "line",
  async buildNormalized(rawSourceId: string): Promise<NormalizedResult | null> {
    const db = await getDb();
    const [row] = await db.select().from(lineMessages).where(eq(lineMessages.id, rawSourceId)).limit(1);
    if (!row) return null;
    return mapLineMessage(row);
  },
};
