/**
 * Microsoft Graph API クライアント
 * - アクセストークンをキャッシュして再利用（有効期限の1分前に自動更新）
 * - メール内容・添付ファイルの取得
 */

import { Readable } from "node:stream";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";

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

  const tenantId = process.env.MicrosoftAppTenantId;
  const clientId = process.env.MicrosoftAppId;
  const clientSecret = process.env.MicrosoftAppPassword;

  if (!tenantId || !clientId || !clientSecret) {
    throw new Error(
      "Microsoft Graph credentials are not set. Required: MicrosoftAppTenantId, MicrosoftAppId, MicrosoftAppPassword.",
    );
  }

  const res = await fetch(
    `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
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
  // 4MB 未満の fileAttachment では Graph がインラインで base64 を返す。
  // 4MB 以上 / itemAttachment / referenceAttachment では null。
  // 大型は openAttachmentStream() でストリーム取得する。
  contentBytes: string | null;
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
// 添付ファイル取得
// - メタデータ + 4MB 未満のインライン contentBytes をまとめて返す
// - 4MB 以上はメタデータのみ返し、本体は openAttachmentStream() でストリーム取得
// -----------------------------------------------------------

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
  return data.value as Attachment[];
}

// -----------------------------------------------------------
// 添付ファイル本体のストリーム取得
// 戻り値の Readable はそのまま fs.createWriteStream や
// Azure Blob の BlockBlobClient.uploadStream に流せる
// -----------------------------------------------------------

export async function openAttachmentStream(
  userId: string,
  messageId: string,
  attachmentId: string,
): Promise<Readable> {
  const token = await getAccessToken();

  const res = await fetch(
    `https://graph.microsoft.com/v1.0/users/${userId}/messages/${encodeURIComponent(messageId)}/attachments/${attachmentId}/$value`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  if (!res.ok) {
    throw new Error(`Failed to open attachment stream: ${await res.text()}`);
  }
  if (!res.body) {
    throw new Error("Attachment response has no body");
  }

  return Readable.fromWeb(res.body as unknown as NodeWebReadableStream);
}

// -----------------------------------------------------------
// Subscription (Change Notification) 管理
// -----------------------------------------------------------

// Microsoft Graph の messages リソースは最大 4230 分（70.5 時間）まで延長可。
// 上限ギリギリは避けて 70 時間 (4200 分) を採用する。
export const SUBSCRIPTION_MAX_LIFETIME_MINUTES = 4200;

export interface CreateSubscriptionRequest {
  resource: string;             // "users/{id}/mailFolders('Inbox')/messages" 等
  notificationUrl: string;
  clientState: string;
  changeType?: string;          // 既定 "created"
  lifetimeMinutes?: number;     // 既定 SUBSCRIPTION_MAX_LIFETIME_MINUTES
}

export interface SubscriptionInfo {
  subscriptionId: string;
  expirationDateTime: string;
}

function expirationFromMinutes(minutes: number): string {
  return new Date(Date.now() + minutes * 60 * 1000).toISOString();
}

export async function createGraphSubscription(
  req: CreateSubscriptionRequest,
): Promise<SubscriptionInfo> {
  const token = await getAccessToken();
  const expirationDateTime = expirationFromMinutes(
    req.lifetimeMinutes ?? SUBSCRIPTION_MAX_LIFETIME_MINUTES,
  );

  const res = await fetch("https://graph.microsoft.com/v1.0/subscriptions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      changeType: req.changeType ?? "created",
      notificationUrl: req.notificationUrl,
      resource: req.resource,
      expirationDateTime,
      clientState: req.clientState,
    }),
  });

  if (!res.ok) {
    throw new Error(`Failed to create subscription: ${res.status} ${await res.text()}`);
  }

  const data = (await res.json()) as { id: string; expirationDateTime: string };
  return { subscriptionId: data.id, expirationDateTime: data.expirationDateTime };
}

export async function renewGraphSubscription(
  subscriptionId: string,
  lifetimeMinutes: number = SUBSCRIPTION_MAX_LIFETIME_MINUTES,
): Promise<SubscriptionInfo> {
  const token = await getAccessToken();
  const expirationDateTime = expirationFromMinutes(lifetimeMinutes);

  const res = await fetch(
    `https://graph.microsoft.com/v1.0/subscriptions/${encodeURIComponent(subscriptionId)}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ expirationDateTime }),
    },
  );

  if (!res.ok) {
    const status = res.status;
    const body = await res.text();
    const err = new Error(`Failed to renew subscription: ${status} ${body}`) as Error & {
      status?: number;
    };
    err.status = status;
    throw err;
  }

  const data = (await res.json()) as { id: string; expirationDateTime: string };
  return { subscriptionId: data.id, expirationDateTime: data.expirationDateTime };
}

export async function deleteGraphSubscription(subscriptionId: string): Promise<void> {
  const token = await getAccessToken();
  const res = await fetch(
    `https://graph.microsoft.com/v1.0/subscriptions/${encodeURIComponent(subscriptionId)}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    },
  );

  // 既に消えている (404) は冪等として許容
  if (!res.ok && res.status !== 404) {
    throw new Error(`Failed to delete subscription: ${res.status} ${await res.text()}`);
  }
}