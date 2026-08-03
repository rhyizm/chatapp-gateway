export type ProjectConfig = {
  name: string;
  slackChannelId?: string;
  teamsChannelId?: string;
  description?: string;
  /** "mention": @mention時のみ反応 / "all": 全メッセージに反応。デフォルト: "mention" */
  triggerOn?: "mention" | "all";
  teamsRetrievalDataSources?: Array<"sharePoint" | "oneDriveBusiness" | "externalItem">;
  teamsRetrievalFilterExpression?: string;
} & (
  | {
      type: "codex";
      projectRoot: string;
    }
  | {
      type: "regulation";
    }
);

export const defaultProjectConfig = {
  triggerOn: "mention",
} satisfies Pick<ProjectConfig, "triggerOn">;

export const defaultTeamsProjectConfig = {
  teamsRetrievalDataSources: ["sharePoint"],
} satisfies Pick<ProjectConfig, "teamsRetrievalDataSources">;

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
    triggerOn: "all",
  },
  {
    name: "minocrCloudflare",
    slackChannelId: "C0AMS69BXU7",
    type: "codex",
    projectRoot: "/Users/rhyizm/Repos/minocr/cloudflare.minocr",
    triggerOn: "all",
  },
  {
    name: "unifiedLlm",
    slackChannelId: "C0ANEBNTHHU",
    type: "codex",
    projectRoot: "/Users/rhyizm/Repos/unified-llm",
    triggerOn: "all",
  },
  {
    name: "buzaiNavi",
    slackChannelId: "C0ANEBXBSSJ",
    type: "codex",
    projectRoot: "/Users/rhyizm/Repos/buzai-navi",
    triggerOn: "all",
  },
  {
    name: "yquery",
    slackChannelId: "C0AP3MV4FUH",
    type: "codex",
    projectRoot: "/Users/rhyizm/Repos/yquery",
    triggerOn: "all",
  },
  {
    name: "lens",
    slackChannelId: "C0B50QLS4TT",
    type: "codex",
    projectRoot: "/Users/rhyizm/Repos/lens",
    triggerOn: "all",
  }
];
