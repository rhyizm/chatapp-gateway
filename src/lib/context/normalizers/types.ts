import type { ActorCandidate, ChannelType, ConversationLevel, ConversationType } from "../types";

export type NormalizedConversation = {
  channelType: ChannelType;
  conversationType: ConversationType;
  level: ConversationLevel;
  externalId: string;
  externalWorkspaceId?: string | null;
  externalTenantId?: string | null;
  title?: string | null;
  permalink?: string | null;
};

export type NormalizedMessage = {
  externalMessageId: string;
  externalThreadId?: string | null;
  /** 返信元の external message id。内部 ID への解決は永続化時に行う */
  parentExternalMessageId?: string | null;
  subject?: string | null;
  text: string;
  html?: string | null;
  sentAt: string;
  receivedAt: string;
  permalink?: string | null;
};

export type NormalizedAttachment = {
  externalAttachmentId: string;
  filename?: string | null;
  mimeType?: string | null;
  sizeBytes?: number | null;
  storagePath?: string | null;
  rawSourceTable?: string | null;
  rawSourceId?: string | null;
};

/** チャネル別 normalizer が返す中間表現。永続化は normalizeMessage job が共通処理する */
export type NormalizedResult = {
  channelType: ChannelType;
  /** space レベルの親 conversation（Outlook / LINE は無し） */
  parentConversation?: NormalizedConversation | null;
  /** message が属する conversation */
  conversation: NormalizedConversation;
  message: NormalizedMessage;
  attachments: NormalizedAttachment[];
  actor: ActorCandidate | null;
  rawSourceTable: string;
  rawSourceId: string;
};

export interface ChannelNormalizer {
  channelType: ChannelType;
  /** raw record を読み込み中間表現へ変換する。raw が見つからなければ null */
  buildNormalized(rawSourceId: string): Promise<NormalizedResult | null>;
}
