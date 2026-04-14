import type { RetrievalHit } from "../microsoft365/retrievalClient";

export async function callTeamsRetrievalAgent(params: {
  threadMessages: Array<{ userId: string | null; userName: string | null; text: string; createdAt: string | null }>;
  channelMessages: Array<{ userId: string | null; userName: string | null; text: string; createdAt: string | null }>;
  retrievalHits: RetrievalHit[];
  userMessage: string;
}): Promise<string> {
  const { callResponsesApiAgent } = await import("@unified-llm/core");

  const formatMessages = (
    messages: Array<{ userId: string | null; userName: string | null; text: string; createdAt: string | null }>,
  ) =>
    messages.length > 0
      ? messages
          .filter((m) => m.text.trim())
          .map((m, i) => {
            const speaker = m.userName || m.userId || "unknown";
            const time = m.createdAt ? ` ${m.createdAt}` : "";
            return `[${i + 1}]${time} ${speaker}: ${m.text}`;
          })
          .join("\n")
      : "（履歴なし）";

  const retrievalContext =
    params.retrievalHits.length > 0
      ? params.retrievalHits
          .map((hit, i) => {
            const title = typeof hit.resourceMetadata?.title === "string" ? hit.resourceMetadata.title : hit.webUrl ?? "Untitled";
            const extracts = (hit.extracts ?? []).map((e) => `- ${e.text}`).join("\n");
            return `[${i + 1}] ${title}\nURL: ${hit.webUrl ?? "N/A"}\n${extracts}`;
          })
          .join("\n\n")
      : "（Microsoft 365 Retrieval API の検索結果なし）";

  const response = await callResponsesApiAgent({
    apiKey: process.env.OPENAI_API_KEY || "",
    model: process.env.TEAMS_AGENT_MODEL || "gpt-5-mini",
    baseInput: [
      {
        role: "developer",
        content: [
          "あなたはMicrosoft Teamsチャンネルで動作する社内アシスタントです。",
          "Teamsの会話文脈とMicrosoft 365 Retrieval APIの検索結果を踏まえて、日本語で回答してください。",
          "検索結果に根拠がある場合は、簡潔に出典タイトルまたはURLに触れてください。",
          "検索結果や会話履歴に根拠がない内容は推測だと明示してください。",
          "回答はTeamsに投稿しやすい長さにまとめてください。",
        ].join("\n"),
      },
      {
        role: "user",
        content: [
          `ユーザーの質問:\n${params.userMessage}`,
          `同一スレッド履歴:\n${formatMessages(params.threadMessages)}`,
          `同一チャンネルの直近履歴:\n${formatMessages(params.channelMessages)}`,
          `Microsoft 365検索結果:\n${retrievalContext}`,
        ].join("\n\n"),
      },
    ],
  });

  return typeof response.output === "string" ? response.output : JSON.stringify(response.output);
}
