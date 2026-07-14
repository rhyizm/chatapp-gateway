import { registerContextJobHandler } from "./processQueue";
import { handleNormalizeMessage } from "./normalizeMessage";
import { handleResolveIdentity } from "../identity/resolveIdentity";
import { handleClassifyMessage } from "../classify/classifyMessage";
import { handleUpdateTopicSummary } from "../summarize/updateTopicSummary";
import { handleExtractDecisions } from "../summarize/extractDecisions";
import { handleExtractActionItems } from "../summarize/extractActionItems";

/** Context Layer の全 job handler を登録する (issues/01 §7)。 */
export function registerContextJobHandlers(): void {
  registerContextJobHandler("normalize_message", handleNormalizeMessage);
  registerContextJobHandler("resolve_identity", handleResolveIdentity);
  registerContextJobHandler("classify_message", handleClassifyMessage);
  registerContextJobHandler("update_topic_summary", handleUpdateTopicSummary);
  registerContextJobHandler("extract_decisions", handleExtractDecisions);
  registerContextJobHandler("extract_action_items", handleExtractActionItems);
}
