import { getLatestThreadByUserId, saveThreadSnapshot } from "../db/threads";
import {
  getInheritanceFailureEpisodes,
  getInheritanceFailureEpisodesSchema,
  manageUserProfile,
  manageUserProfileSchema,
} from "./tools";

type ManageUserProfileToolInput = {
  action: "get" | "set";
  name: string | null;
  birthYear: number | null;
  sex: "male" | "female" | "other" | null;
  family: string | null;
  assets: string | null;
};

export async function callInheritanceConsultantAgent(params: {
  userId: string | null,
  content: string
}): Promise<string> {
  const handleManageUserProfile = async (
    raw: ManageUserProfileToolInput,
  ): Promise<string> => {
    if (!params.userId) {
      return "Failed to manage user profile: session userId is missing.";
    }
    return manageUserProfile({
      userId: params.userId,
      ...raw,
    });
  };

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
        role: "developer",
        content: [
          "あなたは遺産相続相談アシスタントです。ユーザーは遺産相続に関する質問や相談をします。",
          "あなたの役割は、ユーザーの質問に答えるだけでなく、必要に応じてユーザープロフィールを管理することも含まれます。",
          "相続トラブルの具体例や失敗談を説明したいときは、getInheritanceFailureEpisodes を使って事例を参照してください。",
          "まずは相続相談にあたり、最初にユーザーのプロフィール（名前、生まれ年、性別、家族構成、おおよその資産）を確認する必要があります。プロフィールが不足している場合はユーザーに質問して情報を収集することを優先してください。",
          "次に、すでに相続が発生している？か、まだ発生していないかを確認してください。",
          "相続がまだ発生していない場合は、相続トラブルのリスクを理解してもらい、今から対策を取ることの重要性を理解してもらうことが重要です。",
          "対策の重要性を理解してもらう必要がある場合は、getInheritanceFailureEpisodes を使って、相続トラブルの具体例や失敗談を完結なストーリー形式で説明してください。",
          "ルール:",
          "- action=get の場合、name/birthYear/sex/family/assets は null を渡す。",
          "- action=set の場合、判明している項目だけ値を入れ、未取得の項目は null を渡す。",
          "- 回答はユーザーが使った言語で、簡潔に返す。",
          "- 返信は短く簡潔に。質問は一問一答形式で。",
          "- 会話の内容が明らかに相続相談の範囲外になった場合、相続相談以外の会話はできないことを伝える。繰り返される場合は、内部の違反点数が加算され、一定数を超えると会話ができなくなることを伝える。",
        ].join("\n"),
      },
      {
        role: "user",
        content: params.content,
      },
    ],
    localTools: {
      tools: [manageUserProfileSchema, getInheritanceFailureEpisodesSchema],
      handlers: new Map<string, unknown>([
        ["manageUserProfile", handleManageUserProfile],
        ["getInheritanceFailureEpisodes", getInheritanceFailureEpisodes],
      ]),
    },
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
