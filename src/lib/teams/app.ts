import {
  AgentApplication,
  type AuthConfiguration,
  CloudAdapter,
  MemoryStorage,
  MessageFactory,
  TurnContext,
  TurnState,
  getAuthConfigWithDefaults,
} from "@microsoft/agents-hosting";
import { ActivityTypes } from "@microsoft/agents-activity";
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
} from "./activity";
import {
  retrieveMicrosoft365GroundingData,
  type RetrievalDataSource,
  type RetrievalHit,
} from "../microsoft365/retrievalClient";

const AUTH_HANDLER_ID = "microsoft365";

function splitEnvList(value: string | undefined, fallback: string[]): string[] {
  return value
    ? value
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean)
    : fallback;
}

function tokenAudienceStartsWith(token: string, prefix: string): boolean {
  try {
    const [, payload] = token.split(".");
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { aud?: string | string[] };
    const audiences = Array.isArray(decoded.aud) ? decoded.aud : [decoded.aud];
    return audiences.some((aud) => typeof aud === "string" && aud.startsWith(prefix));
  } catch {
    return false;
  }
}

function getTeamsAuthConfig() {
  const clientId = process.env.MicrosoftAppId ?? process.env.TEAMS_BOT_ID ?? process.env.AZURE_CLIENT_ID;
  const clientSecret =
    process.env.MicrosoftAppPassword ?? process.env.TEAMS_BOT_PASSWORD ?? process.env.AZURE_CLIENT_SECRET;
  const tenantId =
    process.env.MicrosoftAppTenantId ?? process.env.TEAMS_BOT_TENANT_ID ?? process.env.AZURE_TENANT_ID;

  if (!clientId || !clientSecret || !tenantId) return null;

  return getAuthConfigWithDefaults({
    clientId,
    clientSecret,
    tenantId,
    authority: process.env.authorityEndpoint ?? "https://login.microsoftonline.com",
  });
}

function getRetrievalDataSources(channelId?: string | null): RetrievalDataSource[] {
  const config = channelId ? teamsChannelConfigs[channelId] : undefined;
  const configured = config?.retrievalDataSources ?? defaultTeamsChannelConfig.retrievalDataSources ?? ["sharePoint"];
  return configured;
}

function shouldRespond(context: TurnContext): boolean {
  const activity = context.activity;
  const channelId = getTeamsChannelData(activity).channel?.id;
  const config = channelId ? teamsChannelConfigs[channelId] : undefined;
  const triggerOn = config?.triggerOn ?? defaultTeamsChannelConfig.triggerOn ?? "mention";
  return triggerOn === "all" || isTeamsBotMentioned(activity);
}

async function getGraphDelegatedToken(app: AgentApplication<TurnState>, context: TurnContext): Promise<string | undefined> {
  const current = await app.authorization.getToken(context, AUTH_HANDLER_ID);
  if (!current.token) return undefined;

  if (!tokenAudienceStartsWith(current.token, "api://")) {
    return current.token;
  }

  const scopes = splitEnvList(process.env.TEAMS_GRAPH_OBO_SCOPES, ["https://graph.microsoft.com/.default"]);
  const oboConnection = process.env.TEAMS_GRAPH_OBO_CONNECTION_NAME;

  const exchanged = await app.authorization.exchangeToken(context, AUTH_HANDLER_ID, {
    ...(oboConnection ? { connection: oboConnection } : {}),
    scopes,
  });

  return exchanged.token;
}

async function handleTeamsMessage(app: AgentApplication<TurnState>, context: TurnContext): Promise<void> {
  await saveTeamsActivity(context.activity);
  await saveTeamsConversationReference(context.activity);

  if (!shouldRespond(context)) return;

  const userMessage = removeTeamsBotMention(context.activity) || getTeamsMessageText(context.activity);
  if (!userMessage) return;

  const channelData = getTeamsChannelData(context.activity);
  const conversationId = context.activity.conversation?.id ?? "";
  const channelId = channelData.channel?.id ?? null;
  const rootMessageId = getTeamsRootMessageId(context.activity);

  const graphToken = await getGraphDelegatedToken(app, context);
  if (!graphToken) {
    await context.sendActivity(
      "Microsoft 365 データを参照するには認可が必要です。Teams のサインインカードから認可してから、もう一度依頼してください。",
    );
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

  const response = await context.sendActivity(MessageFactory.text(reply));
  if (response?.id && context.activity.conversation?.id) {
    await upsertTeamsMessage({
      id: response.id,
      tenantId: channelData.tenant?.id ?? null,
      teamId: channelData.team?.id ?? null,
      channelId,
      conversationId: context.activity.conversation.id,
      messageId: response.id,
      rootMessageId,
      replyToId: context.activity.id ?? null,
      fromUserId: context.activity.recipient?.id ?? null,
      fromName: context.activity.recipient?.name ?? null,
      recipientId: context.activity.from?.id ?? null,
      recipientName: context.activity.from?.name ?? null,
      text: reply,
      serviceUrl: context.activity.serviceUrl ?? null,
      hasAttachments: false,
      createdDateTime: new Date().toISOString(),
    });
  }
}

export function createTeamsAgentApp(): {
  app: AgentApplication<TurnState>;
  adapter: CloudAdapter;
  authConfig: AuthConfiguration;
} | null {
  const authConfig = getTeamsAuthConfig();
  if (!authConfig) {
    console.warn("[Teams] Bot credentials are not set. Teams integration is disabled.");
    return null;
  }

  const adapter = new CloudAdapter(authConfig);
  const app = new AgentApplication<TurnState>({
    adapter,
    storage: new MemoryStorage(),
    startTypingTimer: true,
    longRunningMessages: true,
    removeRecipientMention: false,
    authorization: {
      [AUTH_HANDLER_ID]: {
        name: process.env.TEAMS_OAUTH_CONNECTION_NAME ?? "Microsoft365",
        title: "Microsoft 365 にサインイン",
        text: "Microsoft 365 データを参照して回答するため、サインインしてください。",
        enableSso: true,
      },
    },
  });

  app.onError(async (context, error) => {
    logger.error(`[Teams] Agent error: ${error.message}`);
    if (context.activity.type === ActivityTypes.Message) {
      await context.sendActivity("エラーが発生しました。しばらくしてから再度お試しください。").catch(() => {});
    }
  });

  app.onSignInSuccess(async (context) => {
    await context.sendActivity("サインインが完了しました。チャンネルで再度依頼してください。");
  });

  app.onSignInFailure(async (context) => {
    await context.sendActivity("サインインに失敗しました。もう一度お試しください。");
  });

  app.addRoute(
    async (context) => context.activity.type === ActivityTypes.Message && shouldRespond(context),
    async (context) => {
      await handleTeamsMessage(app, context);
    },
    false,
    undefined,
    [AUTH_HANDLER_ID],
  );

  return { app, adapter, authConfig };
}
