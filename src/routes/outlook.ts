import { Hono } from "hono";
import { createWriteStream } from "node:fs";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import {
  fetchMailMessage,
  fetchAttachments,
  openAttachmentStream,
} from "../lib/graphClient";
import { upsertOutlookMessage, insertOutlookAttachment } from "../lib/db/outlookMessages";
import { findOutlookSubscriptionById } from "../lib/db/outlookSubscriptions";
import { logger } from "../lib/logger";

interface GraphNotification {
  subscriptionId?: string;
  clientState?: string;
  resourceData?: { id?: string };
}

export const outlookRouter = new Hono();

outlookRouter.post("/", async (c) => {
  // MS Graph subscription validation
  const validationToken = c.req.query("validationToken");
  if (validationToken) {
    return c.text(validationToken, 200, { "Content-Type": "text/plain" });
  }

  const body = (await c.req.json().catch(() => null)) as
    | { value?: GraphNotification[] }
    | null;
  console.log("[/api/outlook] Request body:", JSON.stringify(body, null, 2));

  for (const notification of body?.value ?? []) {
    const subscriptionId = notification.subscriptionId;
    const messageId = notification.resourceData?.id;
    if (!subscriptionId || !messageId) continue;

    // 通知元のサブスクが台帳に登録されているか確認 + per-row clientState 検証
    const sub = await findOutlookSubscriptionById(subscriptionId);
    if (!sub) {
      logger.warn(`[/api/outlook] Unknown subscriptionId: ${subscriptionId}`);
      continue;
    }
    if (notification.clientState !== sub.clientState) {
      logger.warn(`[/api/outlook] Invalid clientState for ${subscriptionId}`);
      continue;
    }
    const userId = sub.userId;

    try {
      const [message, attachments] = await Promise.all([
        fetchMailMessage(userId, messageId),
        fetchAttachments(userId, messageId),
      ]);

      logger.log(`[/api/outlook] 件名: ${message.subject}`);
      logger.log(`[/api/outlook] 送信者: ${message.from.emailAddress.address}`);
      logger.log(`[/api/outlook] 宛先: ${message.toRecipients.map((r) => r.emailAddress.address).join(", ")}`);
      logger.log(`[/api/outlook] CC: ${message.ccRecipients.map((r) => r.emailAddress.address).join(", ")}`);
      logger.log(`[/api/outlook] 受信日時: ${message.receivedDateTime}`);
      logger.log(`[/api/outlook] スレッドID: ${message.conversationId}`);
      logger.log(`[/api/outlook] 重要度: ${message.importance}`);
      logger.log(`[/api/outlook] 添付ファイル数: ${attachments.length}`);

      await upsertOutlookMessage(message);
      logger.log(`[/api/outlook] メッセージをDBに保存: ${message.id}`);

      for (const attachment of attachments) {
        logger.log(`[/api/outlook]   - ${attachment.name} (${attachment.contentType}, ${attachment.size} bytes)`);
        let savedFilePath: string | null = null;
        const dir = path.join("attachments", message.conversationId);
        const filePath = path.join(dir, attachment.name);
        try {
          await mkdir(dir, { recursive: true });
          if (attachment.contentBytes) {
            // 4MB 未満: Graph がインラインで返した base64 をデコードして書き出す
            await writeFile(filePath, Buffer.from(attachment.contentBytes, "base64"));
          } else {
            // 4MB 以上 / contentBytes 無し: Graph から直接ストリームしてディスクに流す
            const stream = await openAttachmentStream(userId, messageId, attachment.id);
            await pipeline(stream, createWriteStream(filePath));
          }
          savedFilePath = filePath;
          logger.log(`[/api/outlook]   保存完了: ${filePath}`);
        } catch (saveErr) {
          // 途中で失敗した場合、不完全なファイルが残らないように削除する
          await unlink(filePath).catch(() => {});
          logger.error(`[/api/outlook]   保存失敗: ${attachment.name}: ${(saveErr as Error).message}`);
        }
        await insertOutlookAttachment(attachment, message.id, savedFilePath);
        logger.log(`[/api/outlook]   添付ファイルをDBに保存: ${attachment.id}`);
      }
      logger.log(`[/api/outlook] 本文: ${message.body.content}`);
    } catch (err) {
      logger.error(`Failed to fetch message: ${(err as Error).message}`);
    }
  }

  return c.text("", 202);
});
