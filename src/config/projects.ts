export type ProjectConfig = {
  name: string;
  slackChannelId: string;
  description?: string;
} & (
  | {
      type: "codex";
      projectRoot: string;
      /** "all": 全メッセージに反応 / "mention": @メンション時のみ反応。デフォルト: "all" */
      triggerOn?: "all" | "mention";
    }
  | {
      type: "regulation";
    }
);

/**
 * Project と処理設定の一覧。
 * 新しいプロジェクトを追加する場合はここにエントリを追加する。
 */
export const projectConfigs: ProjectConfig[] = [
  {
    name: "regulation",
    slackChannelId: "C0AS209436C",
    type: "regulation",
  },
  {
    name: "kichoAi",
    slackChannelId: "C0AMTMFKPPD",
    type: "codex",
    projectRoot: "/Users/rhyizm/Repos/kicho-ai",
  },
  {
    name: "minocrCloudflare",
    slackChannelId: "C0AMS69BXU7",
    type: "codex",
    projectRoot: "/Users/rhyizm/Repos/minocr/cloudflare.minocr",
  },
  {
    name: "unifiedLlm",
    slackChannelId: "C0ANEBNTHHU",
    type: "codex",
    projectRoot: "/Users/rhyizm/Repos/unified-llm",
  },
  {
    name: "buzaiNavi",
    slackChannelId: "C0ANEBXBSSJ",
    type: "codex",
    projectRoot: "/Users/rhyizm/Repos/buzai-navi",
  },
  {
    name: "yquery",
    slackChannelId: "C0AP3MV4FUH",
    type: "codex",
    projectRoot: "/Users/rhyizm/Repos/yquery",
  },
  {
    name: "lens",
    slackChannelId: "C0B50QLS4TT",
    type: "codex",
    projectRoot: "/Users/rhyizm/Repos/lens",
  }
];
