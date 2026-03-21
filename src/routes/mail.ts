import { Hono } from "hono";
import fs from "node:fs";
import path from "node:path";
import { fetchMailMessage, fetchAttachments } from "../lib/graphClient";
import { upsertMailMessage, insertMailAttachment } from "../lib/db/mailMessages";
import { logger } from "../lib/logger";

export const mailRouter = new Hono();

mailRouter.post("/", async (c) => {
  // MS Graph subscription validation
  const validationToken = c.req.query("validationToken");
  if (validationToken) {
    return c.text(validationToken, 200, { "Content-Type": "text/plain" });
  }

  const body = await c.req.json().catch(() => null);
  console.log("[/api/mail] Request body:", JSON.stringify(body, null, 2));

  // clientState 検証
  const expectedClientState = process.env.AZURE_GRAPHQL_CLIENT_STATE;
  if (expectedClientState) {
    const allValid = body?.value?.every(
      (n: { clientState?: string }) => n.clientState === expectedClientState,
    );
    if (!allValid) {
      logger.warn("Invalid clientState for /api/mail.");
      return c.text("Unauthorized", 401);
    }
  }

  const userId = process.env.AZURE_MAIL_USER;
  if (!userId) {
    logger.error("AZURE_MAIL_USER is not set.");
    return c.text("", 202);
  }

  for (const notification of body?.value ?? []) {
    const messageId = notification.resourceData?.id;
    if (!messageId) continue;

    try {
      const message = await fetchMailMessage(userId, messageId);
      const attachments = message.hasAttachments
        ? await fetchAttachments(userId, messageId)
        : [];

      logger.log(`[/api/mail] 件名: ${message.subject}`);
      logger.log(`[/api/mail] 送信者: ${message.from.emailAddress.address}`);
      logger.log(`[/api/mail] 宛先: ${message.toRecipients.map((r) => r.emailAddress.address).join(", ")}`);
      logger.log(`[/api/mail] CC: ${message.ccRecipients.map((r) => r.emailAddress.address).join(", ")}`);
      logger.log(`[/api/mail] 受信日時: ${message.receivedDateTime}`);
      logger.log(`[/api/mail] スレッドID: ${message.conversationId}`);
      logger.log(`[/api/mail] 重要度: ${message.importance}`);
      logger.log(`[/api/mail] 添付ファイル数: ${attachments.length}`);

      await upsertMailMessage(message);
      logger.log(`[/api/mail] メッセージをDBに保存: ${message.id}`);

      for (const attachment of attachments) {
        logger.log(`[/api/mail]   - ${attachment.name} (${attachment.contentType}, ${attachment.size} bytes)`);
        let savedFilePath: string | null = null;
        try {
          const dir = path.join("attachments", message.conversationId);
          fs.mkdirSync(dir, { recursive: true });
          const filePath = path.join(dir, attachment.name);
          const buffer = Buffer.from(attachment.contentBytes, "base64");
          fs.writeFileSync(filePath, buffer);
          savedFilePath = filePath;
          logger.log(`[/api/mail]   保存完了: ${filePath}`);
        } catch (saveErr) {
          logger.error(`[/api/mail]   保存失敗: ${attachment.name}: ${(saveErr as Error).message}`);
        }
        await insertMailAttachment(attachment, message.id, savedFilePath);
        logger.log(`[/api/mail]   添付ファイルをDBに保存: ${attachment.id}`);
      }
      logger.log(`[/api/mail] 本文: ${message.body.content}`);
    } catch (err) {
      logger.error(`Failed to fetch message: ${(err as Error).message}`);
    }
  }

  return c.text("", 202);
});
