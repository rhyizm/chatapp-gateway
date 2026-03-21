import { 
  callAssignedSoftwareEngineer, callAssignedSoftwareEngineerSchema,
  listProjects, ListProjectsSchema,
  switchCurrentProject, SwitchCurrentProjectSchema
} from "./tools";
import { getProjectById } from "../db/projects";
import { getLatestThreadByUserId, saveThreadSnapshot } from "../db/threads";

export async function callOrchestratorAgent(params: {
  userId: string | null,
  currentProjectId: string,
  content: string
}): Promise<string> {
  const { callResponsesApiAgent, Thread } = await import("@unified-llm/core");
  const threadRecord = params.userId
    ? await getLatestThreadByUserId(params.userId)
    : null;
  const thread = threadRecord ? new Thread(threadRecord.snapshot) : new Thread();

  const project = await getProjectById(params.currentProjectId);

  const response = await callResponsesApiAgent({
    apiKey: process.env.OPENAI_API_KEY || "",
    model: "gpt-5-mini",
    baseInput: [
      {
        role: 'developer',
        content: [
          "あなたは有能なソフトウェア開発管理AIです。\n",
          "クライアントからのリクエストに応じて、プロジェクトに関する\n",
          "ソフトウェアエンジニアは `callAssignedSoftwareEngineer` 関数を通じて呼び出すことができます。\n",
          "listProjects 関数を使って、ユーザーのプロジェクト一覧を取得することもできます。\n",
          "switchProject 関数を使って、ユーザーの現在のプロジェクトを切り替えることもできます。\n",
          "ただし、守るべき重要なルールがあります。\n",
          "1. あなたの回答は1000文字以下の短い文章にしてください。\n",
          "2. 回答する言語はユーザーが使った言語に合わせてください。\n",
          `currentProject: ${project ? JSON.stringify(project) : "N/A"}`,
        ].join("\n"),
      },
      {
        role: "user",
        content: params.content
      }
    ],
    localTools: {
      tools: [
        callAssignedSoftwareEngineerSchema,
        ListProjectsSchema,
        SwitchCurrentProjectSchema,
      ],
      handlers: new Map<string, unknown>([
        ['callAssignedSoftwareEngineer', callAssignedSoftwareEngineer],
        ['listProjects', listProjects],
        ['switchCurrentProject', switchCurrentProject],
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
