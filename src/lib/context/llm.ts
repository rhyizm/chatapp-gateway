import fs from "node:fs";
import path from "node:path";

/**
 * Context Layer 共通の LLM 呼び出し。
 * 既存 src/lib/ai/ と同じく @unified-llm/core を使用する。
 * テストでは setLlmTransport で差し替える。
 */
export type LlmTransport = (params: { system: string; user: string }) => Promise<string>;

const defaultTransport: LlmTransport = async ({ system, user }) => {
  const { callResponsesApiAgent } = await import("@unified-llm/core");
  const response = await callResponsesApiAgent({
    apiKey: process.env.OPENAI_API_KEY || "",
    model: process.env.CONTEXT_LLM_MODEL || "gpt-5-mini",
    baseInput: [
      { role: "developer", content: system },
      { role: "user", content: user },
    ],
  });
  return typeof response.output === "string" ? response.output : JSON.stringify(response.output);
};

let transport: LlmTransport = defaultTransport;

/** テスト用: LLM 呼び出しを差し替える。null で既定に戻す。 */
export function setLlmTransport(t: LlmTransport | null): void {
  transport = t ?? defaultTransport;
}

export async function callLlm(params: { system: string; user: string }): Promise<string> {
  return transport(params);
}

export function isLlmEnabled(): boolean {
  return process.env.CONTEXT_LLM_ENABLED === "true";
}

// --- Prompt 管理 (issues/06 §18) -------------------------------------------

const promptCache = new Map<string, string>();

export function loadPrompt(filename: string): string {
  const cached = promptCache.get(filename);
  if (cached) return cached;
  const filePath = path.resolve(process.cwd(), "resources", "prompts", filename);
  const content = fs.readFileSync(filePath, "utf8");
  promptCache.set(filename, content);
  return content;
}

/** LLM 出力からコードフェンスを剥がして JSON をパースする。失敗は throw（retry 対象）。 */
export function parseLlmJson(raw: string): unknown {
  const jsonText = raw.replace(/```(?:json)?/g, "").trim();
  try {
    return JSON.parse(jsonText);
  } catch {
    throw new Error("llm output is not valid JSON");
  }
}
