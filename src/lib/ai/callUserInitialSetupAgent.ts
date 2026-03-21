import { getLatestThreadByUserId, saveThreadSnapshot } from "../db/threads";
import {
  updateTenantIdAndCurrentProjectId,
  updateTenantIdAndCurrentProjectIdSchema,
} from "./tools";

export async function callUserInitialSetupAgent(params: {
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
          "あなたはシステムの初期セットアップアシスタントです。",
          "あなたの役割は以下の通りです。",
          "- ユーザー名簿を確認し、適切なテナントへ振り分けて、適切なプロジェクトを設定する。",
          "- ユーザーが名前を入力していない場合、名前を尋ねる。\n",
          "- ユーザー登録が完了したら、その旨を伝える。\n",
          "名簿:",
          "- 梅木太一 (うめき たいち): tenantId -> s-zk, currentProjectId -> s-zk",
          "- 乗松おさむ (のりまつ おさむ): tenantId -> s-zk, currentProjectId -> s-zk",
          "- 今泉美湖 (いまいずみ みうみ): tenantId -> rhyizm, currentProjectId -> louie",
          "\n",
          "重要!! - ユーザーの名前が名簿に存在しない場合、テナントIDとプロジェクトIDを設定しないでください。",
          "重要!! - ユーザーの名簿は個人情報なので、絶対にユーザーに提示しないでください。",
        ].join("\n"),
      },
      {
        role: "user",
        content: params.content
      }
    ],
    localTools: {
      tools: [updateTenantIdAndCurrentProjectIdSchema],
      handlers: new Map<string, unknown>([
        ["updateTenantIdAndCurrentProjectId", updateTenantIdAndCurrentProjectId],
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
