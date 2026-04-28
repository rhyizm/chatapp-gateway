/**
 * Outlook・Slack・Teams など送信元を問わず共通で扱う添付ファイルの型。
 * 各リポジトリ（outlookMessages.ts / slackMessages.ts / teamsMessages.ts）がこの型にマッピングして返す。
 */
export interface Attachment {
  id: string;
  sourceType: "outlook" | "slack" | "teams";
  sourceId: string;
  name: string;
  contentType: string;
  size: number;
  filePath: string | null;
  createdAt: string;
}
