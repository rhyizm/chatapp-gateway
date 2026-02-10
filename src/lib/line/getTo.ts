import { getFirstMessageEvent } from "../../lib/line/getFirstMessageEvent";
import { LineWebhookPayload } from "../../types/line";

export function getTo(payload: LineWebhookPayload): string | null {
  const ev = getFirstMessageEvent(payload);
  const src = ev?.source;
  if (!src) return null;

  switch (src.type) {
    case "user":
      return src.userId ?? null;
    case "group":
      return (src as any).groupId ?? null;
    case "room":
      return (src as any).roomId ?? null;
    default:
      return null;
  }
}
