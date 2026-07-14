import fs from "node:fs";
import path from "node:path";

const REGULATIONS_PATH = path.resolve(
  process.cwd(),
  "resources",
  "rag",
  "機密情報に関する規定一覧.md",
);

const regulations = fs.readFileSync(REGULATIONS_PATH, "utf8");

export async function callSlackRegulationAgent(params: {
  threadMessages: Array<{ user: string; text: string }>;
  userMessage: string;
}): Promise<string> {
  const { callResponsesApiAgent } = await import("@unified-llm/core");

  const threadContext =
    params.threadMessages.length > 0
      ? params.threadMessages.map((m, i) => `[${i + 1}] ${m.text}`).join("\n")
      : "（スレッド履歴なし）";

  const response = await callResponsesApiAgent({
    apiKey: process.env.OPENAI_API_KEY || "",
    model: "gpt-5.4-mini",
    baseInput: [
      {
        role: "developer",
        content: [
          "あなたは『社内規定』に基づいて回答するアシスタントです。",
          "以下の規定本文を唯一の根拠として、ユーザーの質問に日本語で簡潔に回答してください。",
          "規定に明記されていない事項について推測して新しい規定を作成することはせず、必ず『規定に基づく回答』をしてください。",
          "回答時は該当する規定の項目名や条番号があれば引用してください。",
          "",
          "---- 機密情報に関する規定 ----",
          regulations,
          "---- ここまで ----",
        ].join("\n"),
      },
      {
        role: "user",
        content: `スレッド履歴:\n${threadContext}\n\nメッセージ: ${params.userMessage}`,
      },
    ],
  });

  return typeof response.output === "string"
    ? response.output
    : JSON.stringify(response.output);
}
