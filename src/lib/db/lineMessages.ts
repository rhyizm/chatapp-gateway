import getDb from "./client";
import { lineMessages } from "./schema";
import type { LineEvent } from "../../types/line";
import { enqueueNormalizeMessage } from "../context/enqueueNormalize";

export interface LineMessageParams {
  id: string;
  userId?: string | null;
  lineUserId?: string | null;
  replyToken?: string | null;
  messageType: string;
  text?: string | null;
  sourceType?: "user" | "group" | "room" | null;
  sourceId?: string | null;
  timestamp?: number | null;
  rawEvent?: LineEvent | null;
}

export async function upsertLineMessage(params: LineMessageParams): Promise<void> {
  const db = await getDb();
  await db
    .insert(lineMessages)
    .values({
      id: params.id,
      userId: params.userId ?? null,
      lineUserId: params.lineUserId ?? null,
      replyToken: params.replyToken ?? null,
      messageType: params.messageType,
      text: params.text ?? "",
      sourceType: params.sourceType ?? null,
      sourceId: params.sourceId ?? null,
      timestamp: params.timestamp ?? null,
      rawEvent: params.rawEvent ? JSON.stringify(params.rawEvent) : null,
    })
    .onConflictDoNothing();

  await enqueueNormalizeMessage("line", "line_messages", params.id);
}
