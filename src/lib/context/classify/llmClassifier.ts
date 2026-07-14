import { callLlm, loadPrompt, parseLlmJson, setLlmTransport } from "../llm";
import type { ChannelType } from "../types";

// 後方互換: テストは本モジュール経由でも transport を差し替えられる
export { setLlmTransport };

export const LLM_CLASSIFIER_VERSION = "llm-v1";

// --- 入出力型 (issues/06 §8) ----------------------------------------------

export type LlmClassificationInput = {
  message: {
    id: string;
    channelType: ChannelType;
    conversationTitle?: string | null;
    subject?: string | null;
    text: string;
    sentAt: string;
    author?: {
      personId?: string | null;
      displayName?: string | null;
    };
  };
  candidates: {
    projects: {
      id: string;
      name: string;
      description?: string | null;
      aliases: string[];
    }[];
    topics: {
      id: string;
      projectId: string;
      title: string;
      summary?: string | null;
      status: string;
    }[];
    similarMessages: {
      id: string;
      projectId?: string | null;
      topicId?: string | null;
      text: string;
    }[];
  };
};

export type LlmClassificationOutput = {
  projectId: string | null;
  topicId: string | null;
  decision: "existing_topic" | "new_topic" | "unknown";
  proposedTopicTitle?: string;
  confidence: number;
  reason: string;
  evidenceMessageIds: string[];
};

// --- 出力検証 ---------------------------------------------------------------

/** LLM 出力の JSON を検証する。検証失敗は throw し retry 対象にする (issues/06 §18)。 */
export function validateLlmOutput(raw: string, input: LlmClassificationInput): LlmClassificationOutput {
  const obj = parseLlmJson(raw) as Record<string, unknown>;

  const decision = obj.decision;
  if (decision !== "existing_topic" && decision !== "new_topic" && decision !== "unknown") {
    throw new Error("llm output has invalid decision");
  }
  const confidence = typeof obj.confidence === "number" ? obj.confidence : NaN;
  if (Number.isNaN(confidence) || confidence < 0 || confidence > 1) {
    throw new Error("llm output has invalid confidence");
  }

  const projectId = typeof obj.projectId === "string" ? obj.projectId : null;
  const topicId = typeof obj.topicId === "string" ? obj.topicId : null;

  // LLM は候補から選択させる。候補外 ID は unknown 扱いにする (issues/06 §8)
  const projectIds = new Set(input.candidates.projects.map((p) => p.id));
  const topicIds = new Set(input.candidates.topics.map((t) => t.id));
  if (projectId != null && !projectIds.has(projectId)) {
    return { projectId: null, topicId: null, decision: "unknown", confidence: 0, reason: "llm returned unknown projectId", evidenceMessageIds: [] };
  }
  if (topicId != null && !topicIds.has(topicId)) {
    return { projectId, topicId: null, decision: projectId ? "new_topic" : "unknown", confidence: confidence * 0.8, reason: "llm returned unknown topicId", evidenceMessageIds: [] };
  }

  return {
    projectId,
    topicId,
    decision,
    proposedTopicTitle: typeof obj.proposedTopicTitle === "string" ? obj.proposedTopicTitle : undefined,
    confidence,
    reason: typeof obj.reason === "string" ? obj.reason : "",
    evidenceMessageIds: Array.isArray(obj.evidenceMessageIds)
      ? obj.evidenceMessageIds.filter((v): v is string => typeof v === "string")
      : [],
  };
}

// --- 呼び出し ---------------------------------------------------------------

export async function callLlmClassifier(input: LlmClassificationInput): Promise<LlmClassificationOutput> {
  const system = loadPrompt("classify-message.v1.md");
  const user = JSON.stringify(input, null, 2);
  const raw = await callLlm({ system, user });
  return validateLlmOutput(raw, input);
}
