import crypto from "node:crypto";
import { callCodex } from "../callCodex";
import { callOrchestratorAgent } from "../ai/callOrchestratorAgent";
import { switchMode } from "../db/mode";
import { getProjectById } from "../db/projects";
import { clearLatestThreadPreviousResponseId } from "../db/threads";
import { getUserByLineId } from "../db/users";
import { getFirstMessageEvent } from "../line";
import { LineWebhookPayload } from "../../types/line";
import { User } from "../../types/user";

export type Logger = {
  log: (message: string) => void;
  warn: (message: string) => void;
  error: (message: string) => void;
};

export type ReplyPusher = (to: string, accessToken: string, message: string) => Promise<void>;

/** ---- Signature ---- */
export function verifyLineSignature(body: string, signature: string | null, channelSecret: string): boolean {
  if (!signature) return false;

  const expected = crypto.createHmac("sha256", channelSecret).update(body, "utf8").digest("base64");

  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** ---- Payload helpers（可読性のために切り出し）---- */
export function parsePayload(bodyText: string): LineWebhookPayload | null {
  try {
    return bodyText ? (JSON.parse(bodyText) as LineWebhookPayload) : { events: [] };
  } catch {
    return null;
  }
}

/**
 * “ユーザーID” として扱うものを返す。
 * - user: userId が取れる
 * - group/room: userId が取れないことがある（その場合 null）
 */
export async function getUser(payload: LineWebhookPayload): Promise<User | null> {
  const ev = getFirstMessageEvent(payload);
  const src = ev?.source;
  if (!src?.type) return null;

  // LINEは group/room のイベントで userId が来ない場合がある
  if (!src.userId) return null;

  const userRecord = await getUserByLineId(src.userId);

  if (!userRecord) return null;

  return userRecord;
}

/** テキストメッセージだけ抜く（無ければ null） */
export function getTextMessage(payload: LineWebhookPayload): string | null {
  const ev = getFirstMessageEvent(payload);
  const msg = ev?.message;
  if (!msg) return null;
  if (msg.type !== "text") return null;
  return msg.text ?? null;
}

export function getFollowUserId(payload: LineWebhookPayload): string | null {
  const events = Array.isArray(payload.events) ? payload.events : [];
  const ev = events.find((event) => event?.type === "follow");
  if (!ev) return null;
  if (ev.source?.type !== "user") return null;
  return ev.source.userId ?? null;
}

export async function handleModeSwitch(
  user: User | null,
  receivedMessage: string | null,
  channelAccessToken: string,
  to: string | null,
  logger: Logger,
  push: ReplyPusher,
): Promise<boolean> {
  const normalizedMessage = receivedMessage?.trim() ?? "";
  const parts = normalizedMessage.split(/\s+/);
  const command = parts[0] ?? "";
  let nextMode: string | null = null;

  if (command === "/coding") {
    nextMode = "coding";
  } else if (command === "/chat") {
    nextMode = "chat";
  } else if (command === "/mode") {
    nextMode = null;
  } else if (command === "/project") {
    nextMode = null;
  } else {
    return false;
  }

  if (!user?.id) {
    logger.error("Mode command requested but user is missing.");
    if (to) {
      await push(to, channelAccessToken, "Mode command failed: user is missing.");
    }
    return true;
  }

  if (command === "/mode") {
    if (to) {
      await push(to, channelAccessToken, `Current mode is ${user.mode ?? "default"}.`);
    }
    return true;
  }

  if (command === "/project") {
    const currentProjectId = user.currentProjectId;
    const project = currentProjectId ? await getProjectById(currentProjectId) : null;
    if (!project?.name) {
      if (to) {
        await push(to, channelAccessToken, "Current project is not set.");
      }
      return true;
    }

    if (to) {
      await push(to, channelAccessToken, project.name);
    }
    return true;
  }

  const updated = await switchMode(user.id, nextMode);
  if (!updated) {
    logger.error("Mode switch failed.");
    if (to) {
      await push(to, channelAccessToken, "Mode switch failed.");
    }
    return true;
  }

  if (to) {
    await push(to, channelAccessToken, `Mode switched to ${nextMode}.`);
  }

  return true;
}

export async function handleRefresh(
  user: User | null,
  receivedMessage: string | null,
  channelAccessToken: string,
  to: string | null,
  logger: Logger,
  push: ReplyPusher,
): Promise<boolean> {
  const normalizedMessage = receivedMessage?.trim() ?? "";
  if (!normalizedMessage.startsWith("/refresh")) return false;

  if (!user?.id) {
    logger.error("Refresh requested but user is missing.");
    if (to) {
      await push(to, channelAccessToken, "Refresh failed: user is missing.");
    }
    return true;
  }

  const mode = user.mode ?? "default";

  if (mode === "coding") {
    const currentProjectId = user.currentProjectId;
    const project = currentProjectId ? await getProjectById(currentProjectId) : null;
    const projectRoot = project?.root;

    if (!projectRoot) {
      logger.error("LINE refresh failed: current project root is missing.");
      if (to) {
        await push(to, channelAccessToken, "Refresh failed: project root is missing.");
      }
      return true;
    }

    const codexInput =
      "新しいセッションを始めます。あなたはただ「新しいセッションを開始しました。何から始めますか？」と返事してください。";
    const replyText = callCodex({ projectRoot, input: codexInput, resume: false });

    if (to) {
      await push(to, channelAccessToken, replyText);
    }

    return true;
  }

  const cleared = await clearLatestThreadPreviousResponseId(user.id);
  if (!cleared) {
    logger.warn("Refresh requested but no thread found.");
    if (to) {
      await push(to, channelAccessToken, "Refresh failed: no thread found.");
    }
    return true;
  }

  if (to) {
    await push(to, channelAccessToken, "Refresh completed.");
  }

  return true;
}

export type BuildReplyResult = {
  text: string | null;
  errorReason?: "no_project_root";
};

export async function callAgent(
  user: User,
  input: string,
  logger: Logger,
): Promise<BuildReplyResult> {
  let mode = user.mode ?? "chat";
  const tenantId = user.tenantId;
  if (tenantId === "s-zk") {
    mode = "coding";
  }
  if (tenantId === "rhyizm" ) {
    mode = "chat:rhyizm";
  }

  if (mode === "coding") {
    const resume = true;
    const codexInput = input;
    const currentProjectId = user?.currentProjectId;
    const project = currentProjectId ? await getProjectById(currentProjectId) : null;
    const projectRoot = project?.root;

    if (!projectRoot) {
      logger.error("LINE codex call failed: current project root is missing.");
      return { text: null, errorReason: "no_project_root" };
    }

    return { text: callCodex({ projectRoot, input: codexInput, resume }) };
  }

  if (mode === "chat:rhyizm") {
    const response = await callOrchestratorAgent({
      userId: user?.id ?? null,
      currentProjectId: user?.currentProjectId ?? "default",
      content: `${input}`,
    });
    return { text: response };
  }

  return {
    text: await callOrchestratorAgent({
      userId: user?.id ?? null,
      currentProjectId: user?.currentProjectId ?? "default",
      content: input,
    }),
  };
}
