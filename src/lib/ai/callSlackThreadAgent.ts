export async function callSlackThreadAgent(params: {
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
    model: "gpt-5-mini",
    baseInput: [
      {
        role: "developer",
        content: [
          "あなたは親切なアシスタントです。",
          "ユーザーからスレッドの履歴とメッセージが渡されます。",
          "スレッドの文脈を踏まえたうえで、ユーザーのメッセージに日本語で回答してください。",
          "回答は簡潔にまとめてください。",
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
