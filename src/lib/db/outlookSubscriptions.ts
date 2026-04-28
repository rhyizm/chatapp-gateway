import { and, eq, lt } from "drizzle-orm";
import getDb from "./client";
import { outlookSubscriptions } from "./schema";

export type OutlookSubscriptionRow = typeof outlookSubscriptions.$inferSelect;
export type OutlookSubscriptionStatus = OutlookSubscriptionRow["status"];

export interface InsertOutlookSubscriptionInput {
  subscriptionId: string;
  userId: string;
  resource: string;
  clientState: string;
  expirationDateTime: string;
  notificationUrl: string;
}

export async function insertOutlookSubscription(
  input: InsertOutlookSubscriptionInput,
): Promise<void> {
  const db = await getDb();
  await db.insert(outlookSubscriptions).values({
    subscriptionId: input.subscriptionId,
    userId: input.userId,
    resource: input.resource,
    clientState: input.clientState,
    expirationDateTime: input.expirationDateTime,
    notificationUrl: input.notificationUrl,
  });
}

export async function findOutlookSubscriptionById(
  subscriptionId: string,
): Promise<OutlookSubscriptionRow | null> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(outlookSubscriptions)
    .where(eq(outlookSubscriptions.subscriptionId, subscriptionId))
    .limit(1);
  return rows[0] ?? null;
}

export async function listOutlookSubscriptions(filter?: {
  userId?: string;
  status?: OutlookSubscriptionStatus;
}): Promise<OutlookSubscriptionRow[]> {
  const db = await getDb();
  const conditions = [];
  if (filter?.userId) conditions.push(eq(outlookSubscriptions.userId, filter.userId));
  if (filter?.status) conditions.push(eq(outlookSubscriptions.status, filter.status));

  if (conditions.length === 0) {
    return db.select().from(outlookSubscriptions);
  }
  return db
    .select()
    .from(outlookSubscriptions)
    .where(conditions.length === 1 ? conditions[0] : and(...conditions));
}

export async function listOutlookSubscriptionsExpiringBefore(
  isoTimestamp: string,
): Promise<OutlookSubscriptionRow[]> {
  const db = await getDb();
  return db
    .select()
    .from(outlookSubscriptions)
    .where(
      and(
        eq(outlookSubscriptions.status, "active"),
        lt(outlookSubscriptions.expirationDateTime, isoTimestamp),
      ),
    );
}

export async function markOutlookSubscriptionRenewed(
  subscriptionId: string,
  expirationDateTime: string,
): Promise<void> {
  const db = await getDb();
  await db
    .update(outlookSubscriptions)
    .set({
      expirationDateTime,
      lastRenewedAt: new Date().toISOString(),
      status: "active",
      lastError: null,
    })
    .where(eq(outlookSubscriptions.subscriptionId, subscriptionId));
}

export async function markOutlookSubscriptionFailed(
  subscriptionId: string,
  status: Extract<OutlookSubscriptionStatus, "expired" | "failed">,
  errorMessage: string,
): Promise<void> {
  const db = await getDb();
  await db
    .update(outlookSubscriptions)
    .set({ status, lastError: errorMessage })
    .where(eq(outlookSubscriptions.subscriptionId, subscriptionId));
}

export async function deleteOutlookSubscription(subscriptionId: string): Promise<void> {
  const db = await getDb();
  await db
    .delete(outlookSubscriptions)
    .where(eq(outlookSubscriptions.subscriptionId, subscriptionId));
}
