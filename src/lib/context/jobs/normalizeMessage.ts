import { enqueueContextJob } from "../../db/contextJobs";
import { getCompletedOcrResultByAttachment } from "../../db/ocrResults";
import { upsertUnifiedAttachment } from "../../db/unifiedAttachments";
import { upsertUnifiedConversation } from "../../db/unifiedConversations";
import { findUnifiedMessageIdByStableKey, upsertUnifiedMessage } from "../../db/unifiedMessages";
import { buildMessageStableKey } from "../types";
import type { NormalizeMessagePayload } from "../types";
import { lineNormalizer } from "../normalizers/line";
import { outlookNormalizer } from "../normalizers/outlook";
import { slackNormalizer } from "../normalizers/slack";
import { teamsNormalizer } from "../normalizers/teams";
import type { ChannelNormalizer, NormalizedResult } from "../normalizers/types";

export const normalizers: Record<string, ChannelNormalizer> = {
  slack: slackNormalizer,
  teams: teamsNormalizer,
  outlook: outlookNormalizer,
  line: lineNormalizer,
};

/**
 * normalize_message job handler (issues/04)。
 * raw → UnifiedConversation / UnifiedMessage / UnifiedAttachment へ冪等に upsert し、
 * 成功後に resolve_identity job を enqueue する。
 */
export async function handleNormalizeMessage(payload: NormalizeMessagePayload): Promise<void> {
  const normalizer = normalizers[payload.channelType];
  if (!normalizer) throw new Error(`unsupported channelType: ${payload.channelType}`);

  const result = await normalizer.buildNormalized(payload.rawSourceId);
  if (!result) {
    throw new Error(`raw record not found: ${payload.rawSourceTable}/${payload.rawSourceId}`);
  }

  const messageId = await persistNormalizedResult(result);

  if (result.actor) {
    await enqueueContextJob("resolve_identity", { messageId }, `${messageId}:author`);
  }
}

export async function persistNormalizedResult(result: NormalizedResult): Promise<string> {
  // 1. space conversation (あれば)
  let parentConversationId: string | null = null;
  if (result.parentConversation) {
    parentConversationId = await upsertUnifiedConversation(result.parentConversation);
  }

  // 2. message が属する conversation
  const conversationId = await upsertUnifiedConversation({
    ...result.conversation,
    parentConversationId,
  });

  // 3. 親メッセージの内部 ID 解決（未正規化なら null のまま）
  let parentMessageId: string | null = null;
  if (result.message.parentExternalMessageId) {
    parentMessageId = await findUnifiedMessageIdByStableKey(
      buildMessageStableKey({
        channelType: result.channelType,
        externalWorkspaceId: result.conversation.externalWorkspaceId,
        externalTenantId: result.conversation.externalTenantId,
        externalMessageId: result.message.parentExternalMessageId,
      }),
    );
  }

  // 4. message upsert
  const messageId = await upsertUnifiedMessage({
    channelType: result.channelType,
    conversationId,
    externalMessageId: result.message.externalMessageId,
    externalWorkspaceId: result.conversation.externalWorkspaceId,
    externalTenantId: result.conversation.externalTenantId,
    externalThreadId: result.message.externalThreadId,
    parentMessageId,
    subject: result.message.subject,
    text: result.message.text,
    html: result.message.html,
    sentAt: result.message.sentAt,
    receivedAt: result.message.receivedAt,
    permalink: result.message.permalink,
    rawSourceTable: result.rawSourceTable,
    rawSourceId: result.rawSourceId,
  });

  // 5. attachments（OCR 結果があれば反映。未完了でも record は作る: issues/04 §9.1）
  for (const attachment of result.attachments) {
    let ocrResultId: string | null = null;
    let extractedText: string | null = null;
    if (result.channelType !== "line") {
      const ocr = await getCompletedOcrResultByAttachment(result.channelType, attachment.externalAttachmentId);
      if (ocr) {
        ocrResultId = ocr.id;
        extractedText = ocr.summary;
      }
    }
    await upsertUnifiedAttachment({
      messageId,
      channelType: result.channelType,
      externalAttachmentId: attachment.externalAttachmentId,
      filename: attachment.filename,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
      storagePath: attachment.storagePath,
      ocrResultId,
      extractedText,
      rawSourceTable: attachment.rawSourceTable,
      rawSourceId: attachment.rawSourceId,
    });
  }

  return messageId;
}
