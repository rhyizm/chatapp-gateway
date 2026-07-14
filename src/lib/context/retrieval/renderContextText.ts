import type { AiProjectContext, AiTopicContext } from "./buildProjectContext";

/**
 * AiProjectContext を AI に渡すプレーンテキストへ整形する (issues/06 §16)。
 */
export function renderContextText(context: AiProjectContext): string {
  const lines: string[] = [];
  lines.push(`Project: ${context.project.name}`);
  if (context.project.description) lines.push(`Description: ${context.project.description}`);

  for (const topicContext of context.relevantTopics) {
    lines.push("");
    lines.push(...renderTopic(topicContext));
  }

  if (context.decisions.length > 0) {
    lines.push("");
    lines.push("Decisions:");
    for (const decision of context.decisions) {
      lines.push(`- ${decision.title}${decision.detail ? `: ${decision.detail}` : ""}`);
    }
  }

  if (context.actionItems.length > 0) {
    lines.push("");
    lines.push("Action Items:");
    for (const item of context.actionItems) {
      const due = item.dueDate ? ` (due: ${item.dueDate})` : "";
      lines.push(`- [${item.status}] ${item.title}${due}`);
    }
  }

  return lines.join("\n");
}

function renderTopic(topicContext: AiTopicContext): string[] {
  const lines: string[] = [];
  lines.push(`Topic: ${topicContext.topic.title}`);
  lines.push(`Status: ${topicContext.topic.status}`);

  const summary = topicContext.summary;
  if (summary) {
    lines.push("");
    lines.push("Summary:");
    lines.push(summary.summary);
    if (summary.latestProgress.length > 0) {
      lines.push("");
      lines.push("Recent Progress:");
      for (const progress of summary.latestProgress) lines.push(`- ${progress}`);
    }
    if (summary.openQuestions.length > 0) {
      lines.push("");
      lines.push("Open Questions:");
      for (const question of summary.openQuestions) lines.push(`- ${question}`);
    }
    if (summary.risks.length > 0) {
      lines.push("");
      lines.push("Risks:");
      for (const risk of summary.risks) lines.push(`- ${risk}`);
    }
  }

  if (topicContext.participants.length > 0) {
    lines.push("");
    lines.push("Participants:");
    for (const participant of topicContext.participants) {
      lines.push(`- ${participant.displayName}${participant.roleInProject ? `: ${participant.roleInProject}` : ""}`);
    }
  }

  if (topicContext.recentMessages.length > 0) {
    lines.push("");
    lines.push("Recent Messages:");
    for (const message of topicContext.recentMessages) {
      const date = message.sentAt.slice(0, 10);
      const place = message.conversationTitle ? ` ${message.conversationTitle}` : "";
      const author = message.authorName ?? "unknown";
      lines.push(`[${date} ${message.channelType}${place}] ${author}: ${truncate(message.text, 200)}`);
    }
  }

  return lines;
}

function truncate(text: string, max: number): string {
  const singleLine = text.replace(/\s*\n\s*/g, " ");
  return singleLine.length <= max ? singleLine : `${singleLine.slice(0, max)}…`;
}
