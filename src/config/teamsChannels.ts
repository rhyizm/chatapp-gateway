export type TeamsChannelConfig = {
  /** "mention": @mention時のみ反応 / "all": 全メッセージに反応。デフォルト: "mention" */
  triggerOn?: "mention" | "all";
  retrievalDataSources?: Array<"sharePoint" | "oneDriveBusiness" | "externalItem">;
  retrievalFilterExpression?: string;
};

/**
 * Teams channel ID と処理設定のマッピング。
 * 未設定のチャンネルは default config で全メッセージ保存、@mention時のみ返信する。
 */
export const teamsChannelConfigs: Record<string, TeamsChannelConfig> = {};

export const defaultTeamsChannelConfig: TeamsChannelConfig = {
  triggerOn: "mention",
  retrievalDataSources: ["sharePoint"],
};
