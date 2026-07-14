import { eq } from "drizzle-orm";
import getDb from "./client";
import { projectRoutingRules } from "./schema";
import type { ChannelType } from "../context/types";

export type ProjectRoutingRuleRecord = typeof projectRoutingRules.$inferSelect;

export type CreateRoutingRuleInput = {
  projectId: string;
  topicId?: string | null;
  channelType?: ChannelType | null;
  conversationId?: string | null;
  conversationExternalId?: string | null;
  emailTo?: string | null;
  emailFromDomain?: string | null;
  subjectIncludes?: string | null;
  keywordIncludes?: string[] | null;
  authorPersonId?: string | null;
  confidence?: number;
  enabled?: boolean;
};

export async function createRoutingRule(input: CreateRoutingRuleInput): Promise<string> {
  const db = await getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.insert(projectRoutingRules).values({
    id,
    projectId: input.projectId,
    topicId: input.topicId ?? null,
    channelType: input.channelType ?? null,
    conversationId: input.conversationId ?? null,
    conversationExternalId: input.conversationExternalId ?? null,
    emailTo: input.emailTo ?? null,
    emailFromDomain: input.emailFromDomain ?? null,
    subjectIncludes: input.subjectIncludes ?? null,
    keywordIncludesJson: input.keywordIncludes ? JSON.stringify(input.keywordIncludes) : null,
    authorPersonId: input.authorPersonId ?? null,
    confidence: input.confidence ?? 0.9,
    enabled: input.enabled ?? true,
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

export async function listEnabledRoutingRules(): Promise<ProjectRoutingRuleRecord[]> {
  const db = await getDb();
  return db.select().from(projectRoutingRules).where(eq(projectRoutingRules.enabled, true));
}
