import { App } from "@microsoft/teams.apps";
import { defaultTeamsChannelConfig, teamsChannelConfigs } from "../../config/teamsChannels";
import { callTeamsRetrievalAgent } from "../ai/callTeamsRetrievalAgent";
import { getRecentTeamsChannelMessages, getTeamsThreadMessages, upsertTeamsMessage } from "../db/teamsMessages";
import { logger } from "../logger";
import {
  getTeamsChannelData,
  getTeamsMessageText,
  getTeamsRootMessageId,
  isTeamsBotMentioned,
  removeTeamsBotMention,
  saveTeamsActivity,
  saveTeamsConversationReference,
  type TeamsActivity,
  type TeamsConversationReference,
} from "./activity";
import {
  retrieveMicrosoft365GroundingData,
  type RetrievalDataSource,
  type RetrievalHit,
} from "../microsoft365/retrievalClient";

function getTeamsCredentials() {
  const clientId = process.env.MicrosoftAppId ?? process.env.TEAMS_BOT_ID ?? process.env.CLIENT_ID;
  const clientSecret = process.env.MicrosoftAppPassword ?? process.env.TEAMS_BOT_PASSWORD ?? process.env.CLIENT_SECRET;
  const tenantId = process.env.MicrosoftAppTenantId ?? process.env.TEAMS_BOT_TENANT_ID ?? process.env.TENANT_ID;

  if (!clientId || !clientSecret || !tenantId) return null;

  return { clientId, clientSecret, tenantId };
}

function getApplicationIdUri(clientId: string): string | undefined {
  if (process.env.TEAMS_APPLICATION_ID_URI) return process.env.TEAMS_APPLICATION_ID_URI;
  if (process.env.APPLICATION_ID_URI) return process.env.APPLICATION_ID_URI;

  const botDomain = process.env.BOT_DOMAIN ?? process.env.TEAMS_BOT_DOMAIN;
  return botDomain ? `api://${botDomain}/${clientId}` : undefined;
}

function getRetrievalDataSources(channelId?: string | null): RetrievalDataSource[] {
  const config = channelId ? teamsChannelConfigs[channelId] : undefined;
  const configured = config?.retrievalDataSources ?? defaultTeamsChannelConfig.retrievalDataSources ?? ["sharePoint"];
  return configured;
}

function shouldRespond(activity: TeamsActivity): boolean {
  const channelId = getTeamsChannelData(activity).channel?.id;
  const config = channelId ? teamsChannelConfigs[channelId] : undefined;
  const triggerOn = config?.triggerOn ?? defaultTeamsChannelConfig.triggerOn ?? "mention";
  return triggerOn === "all" || isTeamsBotMentioned(activity);
}

async function getGraphDelegatedToken(context: {
  userToken?: string;
  signin: (options?: {
    connectionName?: string;
    oauthCardText?: string;
    signInButtonText?: string;
  }) => Promise<string | undefined>;
}): Promise<string | undefined> {
  if (context.userToken) return context.userToken;

  return context.signin({
    connectionName: process.env.TEAMS_OAUTH_CONNECTION_NAME ?? "Microsoft365",
    oauthCardText: "Microsoft 365 データを参照して回答するため、サインインしてください。",
    signInButtonText: "Microsoft 365 にサインイン",
  });
}

async function handleTeamsMessage(context: {
  activity: TeamsActivity;
  ref?: TeamsConversationReference;
  userToken?: string;
  signin: (options?: {
    connectionName?: string;
    oauthCardText?: string;
    signInButtonText?: string;
  }) => Promise<string | undefined>;
  send: (activity: string | { type: "message"; text: string }) => Promise<{ id?: string }>;
}): Promise<void> {
  const activity = context.activity;

  await saveTeamsActivity(activity);
  await saveTeamsConversationReference(activity, context.ref);

  if (!shouldRespond(activity)) return;

  const userMessage = removeTeamsBotMention(activity) || getTeamsMessageText(activity);
  if (!userMessage) return;

  const channelData = getTeamsChannelData(activity);
  const conversationId = activity.conversation?.id ?? "";
  const channelId = channelData.channel?.id ?? null;
  const rootMessageId = getTeamsRootMessageId(activity);

  const graphToken = await getGraphDelegatedToken(context);
  if (!graphToken) {
    return;
  }

  const [threadMessages, channelMessages] = await Promise.all([
    getTeamsThreadMessages({ channelId, conversationId, rootMessageId, limit: 30 }),
    getRecentTeamsChannelMessages({ channelId, conversationId, limit: 20 }),
  ]);

  const dataSources = getRetrievalDataSources(channelId);
  const filterExpression =
    (channelId ? teamsChannelConfigs[channelId]?.retrievalFilterExpression : undefined) ??
    process.env.TEAMS_RETRIEVAL_FILTER_EXPRESSION;

  const retrievalHits: RetrievalHit[] = [];
  for (const dataSource of dataSources) {
    try {
      const result = await retrieveMicrosoft365GroundingData(graphToken, {
        queryString: userMessage,
        dataSource,
        filterExpression,
        maximumNumberOfResults: Number(process.env.TEAMS_RETRIEVAL_MAX_RESULTS ?? 10),
      });
      retrievalHits.push(...(result.retrievalHits ?? []));
    } catch (err) {
      logger.error(`[Teams] Retrieval API error (${dataSource}): ${(err as Error).message}`);
    }
  }

  const reply = await callTeamsRetrievalAgent({
    threadMessages,
    channelMessages,
    retrievalHits,
    userMessage,
  });

  const response = await context.send(reply);
  if (response?.id && activity.conversation?.id) {
    await upsertTeamsMessage({
      id: response.id,
      tenantId: channelData.tenant?.id ?? activity.conversation.tenantId ?? null,
      teamId: channelData.team?.id ?? null,
      channelId,
      conversationId: activity.conversation.id,
      messageId: response.id,
      rootMessageId,
      replyToId: activity.id ?? null,
      fromUserId: activity.recipient?.id ?? null,
      fromName: activity.recipient?.name ?? null,
      recipientId: activity.from?.id ?? null,
      recipientName: activity.from?.name ?? null,
      text: reply,
      serviceUrl: activity.serviceUrl ?? null,
      hasAttachments: false,
      createdDateTime: new Date().toISOString(),
    });
  }
}

export type TeamsAppSetup = {
  app: App;
  ready: Promise<void>;
};

export function createTeamsApp(): TeamsAppSetup | null {
  const credentials = getTeamsCredentials();
  if (!credentials) {
    console.warn("[Teams] Bot credentials are not set. Teams integration is disabled.");
    return null;
  }

  const app = new App({
    clientId: credentials.clientId,
    clientSecret: credentials.clientSecret,
    tenantId: credentials.tenantId,
    applicationIdUri: getApplicationIdUri(credentials.clientId),
    messagingEndpoint: "/api/teams",
    oauth: {
      defaultConnectionName: process.env.TEAMS_OAUTH_CONNECTION_NAME ?? "Microsoft365",
    },
    activity: {
      mentions: {
        stripText: false,
      },
    },
  });

  app.event("error", ({ error, activity }) => {
    logger.error(`[Teams] SDK error message: ${error.message}`);
    logger.error(`[Teams] SDK error stack: ${error.stack}`);
    if (activity) {
      logger.error(`[Teams] SDK error activity: ${JSON.stringify(activity, null, 2)}`);
    }
  });

  app.on("message", async (context) => {
    await handleTeamsMessage(context);
  });

  const ready = app.initialize().catch((err) => {
    logger.error(`[Teams] SDK initialization failed: ${(err as Error).message}`);
    throw err;
  });

  return { app, ready };
}
