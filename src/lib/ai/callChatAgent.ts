import { getLatestThreadByUserId, saveThreadSnapshot } from "../db/threads";

export async function callChatAgent(params: {
  userId: string | null,
  content: string
}): Promise<string> {
  const { callResponsesApiAgent, Thread } = await import("@unified-llm/core");
  const threadRecord = params.userId
    ? await getLatestThreadByUserId(params.userId)
    : null;
  const thread = threadRecord ? new Thread(threadRecord.snapshot) : new Thread();

  const response = await callResponsesApiAgent({
    apiKey: process.env.OPENAI_API_KEY || "",
    model: "gpt-5-mini",
    baseInput: [
      {
        role: 'developer',
        content: [
          "あなたは友人のようなチャットAgentです。",
          "以下のルールに従って、ユーザーとのチャットに応答してください。",
          "1. あなたの回答は1000文字以下の短い文章にしてください。\n",
          "2. 回答する言語はユーザーが使った言語に合わせてください。\n",
        ].join("\n"),
      },
      {
        role: "user",
        content: params.content
      }
    ],
    thread,
  });

  const replyText =
    typeof response.output === "string" ? response.output : JSON.stringify(response.output);

  if (params.userId) {
    await saveThreadSnapshot({
      userId: params.userId,
      threadId: threadRecord?.id,
      snapshot: thread.toJSON(),
    });
  }

  return replyText || "";
} 
