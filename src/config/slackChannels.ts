export type SlackChannelConfig =
  | {
      type: "codex";
      projectRoot: string;
      /** "all": 全メッセージに反応 / "mention": @メンション時のみ反応。デフォルト: "all" */
      triggerOn?: "all" | "mention";
    }
  | {
      type: "regulation";
    };

/**
 * Slack チャンネルID と処理設定のマッピング。
 * 新しいチャンネルを追加する場合はここにエントリを追加する。
 */
export const slackChannelConfigs: Record<string, SlackChannelConfig> = {
  C0AS209436C: {
    type: "regulation",
  },
  C0AMTMFKPPD: {
    type: "codex",
    projectRoot: "/Users/rhyizm/Repos/kicho-ai",
  },
  C0AMS69BXU7: {
    type: "codex",
    projectRoot: "/Users/rhyizm/Repos/minocr/cloudflare.minocr",
  },
  C0ANEBNTHHU: {
    type: "codex",
    projectRoot: "/Users/rhyizm/Repos/unified-llm",
  },
  C0ANEBXBSSJ: {
    type: "codex",
    projectRoot: "/Users/rhyizm/Repos/buzai-navi",
  },
  C0AP3MV4FUH: {
    type: "codex",
    projectRoot: "/Users/rhyizm/Repos/yquery",
  },
  C0B50QLS4TT: {
    type: "codex",
    projectRoot: "/Users/rhyizm/Repos/lens",
  }
};
