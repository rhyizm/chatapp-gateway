import { describe, expect, it } from "vitest";
import { mapSlackMessage, slackTsToIso } from "../normalizers/slack";
import { mapTeamsMessage } from "../normalizers/teams";
import { mapOutlookMessage } from "../normalizers/outlook";
import { mapLineMessage } from "../normalizers/line";

const slackRow = {
  id: "Ev123",
  teamId: "T1",
  channelId: "C1",
  channelType: "channel",
  userId: "U1",
  text: "hello",
  ts: "1720000000.000100",
  eventTs: "1720000000.000100",
  clientMsgId: null,
  subtype: null,
  threadTs: null,
  parentUserId: null,
  blocks: null,
  hasFiles: false,
  createdAt: "2026-07-01 00:00:00",
};

describe("mapSlackMessage (issues/04 §6.3)", () => {
  it("channel(space) と thread の 2 階層を生成する", () => {
    const result = mapSlackMessage(slackRow);
    expect(result.parentConversation?.externalId).toBe("T1:C1");
    expect(result.parentConversation?.level).toBe("space");
    expect(result.conversation.externalId).toBe("T1:C1:1720000000.000100");
    expect(result.conversation.level).toBe("thread");
  });

  it("thread_ts が無い投稿は thread_ts = ts として扱う", () => {
    const result = mapSlackMessage(slackRow);
    expect(result.message.externalThreadId).toBe(slackRow.ts);
    expect(result.message.parentExternalMessageId).toBeNull();
  });

  it("スレッド返信は親 ts を parent とする", () => {
    const result = mapSlackMessage({ ...slackRow, ts: "1720000100.000200", threadTs: "1720000000.000100" });
    expect(result.conversation.externalId).toBe("T1:C1:1720000000.000100");
    expect(result.message.parentExternalMessageId).toBe("1720000000.000100");
  });

  it("ts を ISO 8601 に変換する", () => {
    expect(slackTsToIso("1720000000.000100")).toBe(new Date(1720000000.0001 * 1000).toISOString());
  });

  it("author を ActorCandidate として抽出する", () => {
    const result = mapSlackMessage(slackRow);
    expect(result.actor).toEqual({ channelType: "slack", externalUserId: "U1", externalWorkspaceId: "T1" });
  });
});

const teamsRow = {
  id: "tm-1",
  tenantId: "tenant-1",
  teamId: "team-1",
  channelId: "ch-1",
  conversationId: "conv-1",
  messageId: "act-2",
  rootMessageId: "act-1",
  replyToId: "act-1",
  fromUserId: "aad-1",
  fromName: "田中 太郎",
  recipientId: null,
  recipientName: null,
  text: "<p>返信です</p>",
  textFormat: "html",
  locale: null,
  serviceUrl: null,
  channelData: null,
  entities: null,
  hasAttachments: false,
  createdDateTime: "2026-07-01T10:00:00Z",
  createdAt: "2026-07-01 10:00:01",
};

describe("mapTeamsMessage (issues/04 §6.2)", () => {
  it("channel(space) と post thread の 2 階層を生成する", () => {
    const result = mapTeamsMessage(teamsRow);
    expect(result.parentConversation?.externalId).toBe("team-1:ch-1");
    expect(result.conversation.externalId).toBe("team-1:ch-1:act-1");
    expect(result.conversation.conversationType).toBe("teams_post_thread");
  });

  it("html は text へタグ除去、html 原文は保持する", () => {
    const result = mapTeamsMessage(teamsRow);
    expect(result.message.text).toBe("返信です");
    expect(result.message.html).toBe("<p>返信です</p>");
  });

  it("teamId/channelId の無い 1:1 チャットは conversationId を space とする", () => {
    const result = mapTeamsMessage({ ...teamsRow, teamId: null, channelId: null });
    expect(result.parentConversation?.externalId).toBe("conv-1");
    expect(result.conversation.externalId).toBe("conv-1:act-1");
  });

  it("tenantId を保持する", () => {
    const result = mapTeamsMessage(teamsRow);
    expect(result.conversation.externalTenantId).toBe("tenant-1");
  });
});

const outlookRow = {
  id: "msg-1",
  subject: "Re: 見積書の件",
  receivedDateTime: "2026-07-01T09:00:00Z",
  conversationId: "AAQk-conv",
  fromAddress: "tanaka@example.com",
  fromName: "田中 太郎",
  toRecipients: "[]",
  ccRecipients: "[]",
  bccRecipients: "[]",
  replyTo: "[]",
  bodyContentType: "html",
  bodyContent: "<p>添付をご確認ください。</p>",
  hasAttachments: true,
  importance: "normal" as const,
  isRead: false,
  internetMessageId: "<x@example.com>",
  createdAt: "2026-07-01 09:00:05",
};

describe("mapOutlookMessage (issues/04 §6.1)", () => {
  it("conversationId 単位で 1 階層 thread を生成し、title は Re: 除去する", () => {
    const result = mapOutlookMessage(outlookRow);
    expect(result.parentConversation).toBeNull();
    expect(result.conversation.externalId).toBe("AAQk-conv");
    expect(result.conversation.title).toBe("見積書の件");
  });

  it("raw subject は message.subject に保持する", () => {
    const result = mapOutlookMessage(outlookRow);
    expect(result.message.subject).toBe("Re: 見積書の件");
  });

  it("email を ActorCandidate に含める", () => {
    const result = mapOutlookMessage(outlookRow);
    expect(result.actor?.email).toBe("tanaka@example.com");
  });
});

const lineRow = {
  id: "line-1",
  userId: null,
  lineUserId: "Uxxxx",
  replyToken: null,
  messageType: "text",
  text: "こんにちは",
  sourceType: "group" as const,
  sourceId: "Gyyyy",
  timestamp: 1720000000000,
  rawEvent: null,
  createdAt: "2026-07-01 00:00:00",
};

describe("mapLineMessage (issues/04 §6.4)", () => {
  it("source type に応じた conversation type を割り当てる", () => {
    expect(mapLineMessage(lineRow).conversation.conversationType).toBe("line_group");
    expect(mapLineMessage({ ...lineRow, sourceType: "user" as const, sourceId: "Uxxxx" }).conversation.conversationType).toBe("line_user_chat");
    expect(mapLineMessage({ ...lineRow, sourceType: "room" as const, sourceId: "Rzzzz" }).conversation.conversationType).toBe("line_room");
  });

  it("1 階層 (space) で扱う", () => {
    const result = mapLineMessage(lineRow);
    expect(result.parentConversation).toBeNull();
    expect(result.conversation.level).toBe("space");
    expect(result.conversation.externalId).toBe("Gyyyy");
  });

  it("timestamp(ms) を ISO に変換する", () => {
    expect(mapLineMessage(lineRow).message.sentAt).toBe(new Date(1720000000000).toISOString());
  });

  it("lineUserId が無い場合 actor は null（author 不明でも保存可能: issues/04 §14）", () => {
    expect(mapLineMessage({ ...lineRow, lineUserId: null }).actor).toBeNull();
  });
});
