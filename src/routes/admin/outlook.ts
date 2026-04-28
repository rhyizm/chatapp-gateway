import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import {
  SUBSCRIPTION_MAX_LIFETIME_MINUTES,
  createGraphSubscription,
  deleteGraphSubscription,
  renewGraphSubscription,
} from "../../lib/graphClient";
import {
  deleteOutlookSubscription,
  findOutlookSubscriptionById,
  insertOutlookSubscription,
  listOutlookSubscriptions,
  listOutlookSubscriptionsExpiringBefore,
  markOutlookSubscriptionFailed,
  markOutlookSubscriptionRenewed,
  type OutlookSubscriptionStatus,
} from "../../lib/db/outlookSubscriptions";
import { logger } from "../../lib/logger";

export const adminOutlookRouter = new Hono();

// -----------------------------------------------------------
// 共有シークレット認証
// -----------------------------------------------------------

adminOutlookRouter.use("*", async (c, next) => {
  const expected = process.env.CHATAPP_GATEWAY_APIKEY;
  if (!expected) {
    return c.json(
      { error: "CHATAPP_GATEWAY_APIKEY is not configured on the server." },
      503,
    );
  }
  const presented = c.req.header("X-API-Key");
  if (presented !== expected) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  await next();
});

// -----------------------------------------------------------
// ヘルパ
// -----------------------------------------------------------

type Folder = "inbox" | "all";

function buildResource(userId: string, folder: Folder): string {
  if (folder === "inbox") {
    return `users/${userId}/mailFolders('Inbox')/messages`;
  }
  return `users/${userId}/messages`;
}

function resolveNotificationUrl(explicit?: string): string | null {
  if (explicit) return explicit;
  return process.env.OUTLOOK_NOTIFICATION_URL ?? null;
}

function isGoneError(err: unknown): boolean {
  const status = (err as { status?: number } | null)?.status;
  return status === 404 || status === 410;
}

// -----------------------------------------------------------
// POST / -- サブスク作成
// -----------------------------------------------------------

adminOutlookRouter.post("/", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return c.json({ error: "Invalid JSON body." }, 400);
  }

  const userId = typeof body.userId === "string" ? body.userId.trim() : "";
  const folder: Folder = body.folder === "all" ? "all" : "inbox";
  const notificationUrl = resolveNotificationUrl(body.notificationUrl);

  if (!userId) {
    return c.json({ error: "userId is required." }, 400);
  }
  if (!notificationUrl) {
    return c.json(
      { error: "notificationUrl missing. Set OUTLOOK_NOTIFICATION_URL or pass it in the body." },
      400,
    );
  }

  const resource = buildResource(userId, folder);
  const clientState = randomUUID();

  try {
    const sub = await createGraphSubscription({ resource, notificationUrl, clientState });
    await insertOutlookSubscription({
      subscriptionId: sub.subscriptionId,
      userId,
      resource,
      clientState,
      expirationDateTime: sub.expirationDateTime,
      notificationUrl,
    });
    return c.json(
      {
        subscriptionId: sub.subscriptionId,
        userId,
        resource,
        expirationDateTime: sub.expirationDateTime,
      },
      201,
    );
  } catch (err) {
    logger.error(`[admin/outlook] create failed: ${(err as Error).message}`);
    return c.json({ error: (err as Error).message }, 500);
  }
});

// -----------------------------------------------------------
// GET / -- 一覧
// -----------------------------------------------------------

adminOutlookRouter.get("/", async (c) => {
  const userId = c.req.query("userId") ?? undefined;
  const statusParam = c.req.query("status");
  const status: OutlookSubscriptionStatus | undefined =
    statusParam === "active" || statusParam === "expired" || statusParam === "failed"
      ? statusParam
      : undefined;

  const rows = await listOutlookSubscriptions({ userId, status });
  return c.json({ items: rows });
});

// -----------------------------------------------------------
// POST /renew -- 失効間近のサブスクをまとめて延長
// -----------------------------------------------------------

adminOutlookRouter.post("/renew", async (c) => {
  const windowHoursRaw = c.req.query("windowHours");
  const windowHours = Math.max(1, Math.min(48, Number(windowHoursRaw) || 24));
  const deadline = new Date(Date.now() + windowHours * 60 * 60 * 1000).toISOString();

  const targets = await listOutlookSubscriptionsExpiringBefore(deadline);

  const results = await Promise.all(
    targets.map(async (row) => {
      try {
        const renewed = await renewGraphSubscription(
          row.subscriptionId,
          SUBSCRIPTION_MAX_LIFETIME_MINUTES,
        );
        await markOutlookSubscriptionRenewed(row.subscriptionId, renewed.expirationDateTime);
        return { subscriptionId: row.subscriptionId, ok: true };
      } catch (err) {
        const message = (err as Error).message;
        const status: OutlookSubscriptionStatus = isGoneError(err) ? "expired" : "failed";
        await markOutlookSubscriptionFailed(row.subscriptionId, status, message);
        logger.error(`[admin/outlook] renew failed for ${row.subscriptionId}: ${message}`);
        return { subscriptionId: row.subscriptionId, ok: false, status, error: message };
      }
    }),
  );

  return c.json({
    windowHours,
    examined: targets.length,
    succeeded: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    results,
  });
});

// -----------------------------------------------------------
// DELETE /:subscriptionId -- サブスク削除
// -----------------------------------------------------------

adminOutlookRouter.delete("/:subscriptionId", async (c) => {
  const subscriptionId = c.req.param("subscriptionId");
  const row = await findOutlookSubscriptionById(subscriptionId);
  if (!row) {
    return c.json({ error: "Subscription not found." }, 404);
  }
  try {
    await deleteGraphSubscription(subscriptionId);
    await deleteOutlookSubscription(subscriptionId);
    return c.json({ subscriptionId, deleted: true });
  } catch (err) {
    logger.error(`[admin/outlook] delete failed: ${(err as Error).message}`);
    return c.json({ error: (err as Error).message }, 500);
  }
});

// -----------------------------------------------------------
// POST /:subscriptionId/recreate -- 失効/壊れた行を作り直す
// -----------------------------------------------------------

adminOutlookRouter.post("/:subscriptionId/recreate", async (c) => {
  const subscriptionId = c.req.param("subscriptionId");
  const row = await findOutlookSubscriptionById(subscriptionId);
  if (!row) {
    return c.json({ error: "Subscription not found." }, 404);
  }

  // 既存を Graph 側から削除（失敗は無視: 既に消えているケースが多い）
  await deleteGraphSubscription(subscriptionId).catch((err) => {
    logger.warn(`[admin/outlook] recreate: old delete ignored: ${(err as Error).message}`);
  });
  await deleteOutlookSubscription(subscriptionId);

  const clientState = randomUUID();
  try {
    const sub = await createGraphSubscription({
      resource: row.resource,
      notificationUrl: row.notificationUrl,
      clientState,
    });
    await insertOutlookSubscription({
      subscriptionId: sub.subscriptionId,
      userId: row.userId,
      resource: row.resource,
      clientState,
      expirationDateTime: sub.expirationDateTime,
      notificationUrl: row.notificationUrl,
    });
    return c.json(
      {
        oldSubscriptionId: subscriptionId,
        subscriptionId: sub.subscriptionId,
        userId: row.userId,
        resource: row.resource,
        expirationDateTime: sub.expirationDateTime,
      },
      201,
    );
  } catch (err) {
    logger.error(`[admin/outlook] recreate failed: ${(err as Error).message}`);
    return c.json({ error: (err as Error).message }, 500);
  }
});
