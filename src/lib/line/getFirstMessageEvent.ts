import { LineEvent, LineWebhookPayload } from "../../types/line";

/** 最初の message イベントを拾う（複数 events 対応のための共通処理） */
export function getFirstMessageEvent(payload: LineWebhookPayload): LineEvent | null {
  const events = Array.isArray(payload.events) ? payload.events : [];
  const ev = events.find((e) => e?.type === "message");
  return ev ?? null;
}