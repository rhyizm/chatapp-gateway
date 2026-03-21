export async function callThreadSummaryAgent(
  messages: Array<{ user: string; text: string }>,
): Promise<string> {
  const { callResponsesApiAgent } = await import("@unified-llm/core");

  const threadContent = messages
    .map((m, i) => `[${i + 1}] ${m.text}`)
    .join("\n");

  const response = await callResponsesApiAgent({
    apiKey: process.env.OPENAI_API_KEY || "",
    model: "gpt-5-mini",
    baseInput: [
      {
        role: "developer",
        content: [
          "あなたはSlackスレッドの要約アシスタントです。",
          "与えられたスレッドの内容を日本語で簡潔に要約してください。",
          "要点を箇条書きで整理し、最後に全体のまとめを1〜2文で記述してください。",
          "メンション（<@U...> 形式）のテキストは要約の中に含まないでください。",
        ].join("\n"),
      },
      {
        role: "user",
        content: `以下のSlackスレッドを要約してください:\n\n${threadContent}`,
      },
    ],
  });

  return typeof response.output === "string"
    ? response.output
    : JSON.stringify(response.output);
}
