/**
 * Microsoft Graph API クライアント
 * - アクセストークンをキャッシュして再利用（有効期限の1分前に自動更新）
 * - メール内容・添付ファイルの取得
 */

interface TokenCache {
  accessToken: string;
  expiresAt: number; // Unix timestamp (ms)
}

let tokenCache: TokenCache | null = null;

async function getAccessToken(): Promise<string> {
  const now = Date.now();
  const margin = 60 * 1000; // 1分前に更新

  if (tokenCache && tokenCache.expiresAt - margin > now) {
    return tokenCache.accessToken;
  }

  const res = await fetch(
    `https://login.microsoftonline.com/${process.env.AZURE_TENANT_ID}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: process.env.AZURE_CLIENT_ID!,
        client_secret: process.env.AZURE_CLIENT_SECRET!,
        scope: "https://graph.microsoft.com/.default",
        grant_type: "client_credentials",
      }),
    }
  );

  if (!res.ok) {
    throw new Error(`Token fetch failed: ${await res.text()}`);
  }

  const data = await res.json();

  tokenCache = {
    accessToken: data.access_token,
    expiresAt: now + data.expires_in * 1000,
  };

  return tokenCache.accessToken;
}

// -----------------------------------------------------------
// 型定義
// -----------------------------------------------------------

export interface EmailAddress {
  name: string;
  address: string;
}

export interface Recipient {
  emailAddress: EmailAddress;
}

export interface MailMessage {
  id: string;
  subject: string;
  receivedDateTime: string;
  conversationId: string;
  from: Recipient;
  toRecipients: Recipient[];
  ccRecipients: Recipient[];
  bccRecipients: Recipient[];
  replyTo: Recipient[];
  body: {
    contentType: "HTML" | "Text";
    content: string;
  };
  hasAttachments: boolean;
  importance: "low" | "normal" | "high";
  isRead: boolean;
  internetMessageId: string;
}

export interface Attachment {
  id: string;
  name: string;
  contentType: string;
  size: number;
  isInline: boolean;
  contentBytes: string; // Base64エンコード済み
}

// -----------------------------------------------------------
// メール取得
// -----------------------------------------------------------

export async function fetchMailMessage(
  userId: string,
  messageId: string
): Promise<MailMessage> {
  const token = await getAccessToken();

  const fields = [
    "id",
    "subject",
    "receivedDateTime",
    "conversationId",
    "from",
    "toRecipients",
    "ccRecipients",
    "bccRecipients",
    "replyTo",
    "body",
    "hasAttachments",
    "importance",
    "isRead",
    "internetMessageId",
  ].join(",");

  const res = await fetch(
    `https://graph.microsoft.com/v1.0/users/${userId}/messages/${encodeURIComponent(messageId)}?$select=${fields}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  if (!res.ok) {
    throw new Error(`Failed to fetch message: ${await res.text()}`);
  }

  return res.json();
}

// -----------------------------------------------------------
// 添付ファイル取得（hasAttachments が true の場合のみ呼び出す）
// 4MB以上のファイルは contentBytes が返らないため、ダウンロードURLで別途取得
// -----------------------------------------------------------

const LARGE_ATTACHMENT_THRESHOLD = 4 * 1024 * 1024; // 4MB

export async function fetchAttachments(
  userId: string,
  messageId: string
): Promise<Attachment[]> {
  const token = await getAccessToken();

  const res = await fetch(
    `https://graph.microsoft.com/v1.0/users/${userId}/messages/${encodeURIComponent(messageId)}/attachments`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  if (!res.ok) {
    throw new Error(`Failed to fetch attachments: ${await res.text()}`);
  }

  const data = await res.json();
  const attachments = data.value as Attachment[];

  // 4MB以上の添付ファイルは contentBytes が null のため、ダウンロードURLで取得
  for (const attachment of attachments) {
    if (attachment.size >= LARGE_ATTACHMENT_THRESHOLD || !attachment.contentBytes) {
      attachment.contentBytes = await fetchLargeAttachmentBytes(
        userId,
        messageId,
        attachment.id,
        token
      );
    }
  }

  return attachments;
}

async function fetchLargeAttachmentBytes(
  userId: string,
  messageId: string,
  attachmentId: string,
  token: string
): Promise<string> {
  // ダウンロードセッションを作成
  const sessionRes = await fetch(
    `https://graph.microsoft.com/v1.0/users/${userId}/messages/${encodeURIComponent(messageId)}/attachments/${attachmentId}/$value`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  if (!sessionRes.ok) {
    throw new Error(`Failed to fetch large attachment: ${await sessionRes.text()}`);
  }

  const buffer = await sessionRes.arrayBuffer();
  return Buffer.from(buffer).toString("base64");
}