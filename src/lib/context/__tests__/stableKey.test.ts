import { describe, expect, it } from "vitest";
import { buildConversationStableKey, buildMessageStableKey } from "../types";

describe("stable key (issues/04 §10)", () => {
  it("workspace / tenant を含むキーを生成する", () => {
    expect(
      buildMessageStableKey({
        channelType: "slack",
        externalWorkspaceId: "T123",
        externalMessageId: "1720000000.000100",
      }),
    ).toBe("slack:T123:-:1720000000.000100");
  });

  it("workspace / tenant が無い場合はプレースホルダで安定させる", () => {
    expect(
      buildConversationStableKey({ channelType: "line", externalId: "U999" }),
    ).toBe("line:-:-:U999");
  });

  it("同一入力からは同一キーが生成される（冪等 upsert の前提）", () => {
    const params = {
      channelType: "teams" as const,
      externalTenantId: "tenant-1",
      externalMessageId: "act-1",
    };
    expect(buildMessageStableKey(params)).toBe(buildMessageStableKey(params));
  });
});
