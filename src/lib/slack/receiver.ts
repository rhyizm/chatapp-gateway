import type { App, Receiver, ReceiverEvent } from "@slack/bolt";
import type { Context } from "hono";
import { createHmac } from "node:crypto";

/**
 * Hono と @slack/bolt を統合するカスタム Receiver。
 * - Hono のルートから handle() を呼び出すことでイベントを処理する
 * - 署名検証・URL verification・Bolt へのディスパッチを担う
 */
export class HonoReceiver implements Receiver {
  private boltApp?: App;

  constructor(private readonly signingSecret: string) {}

  init(app: App): void {
    this.boltApp = app;
  }

  start(): Promise<void> {
    return Promise.resolve();
  }

  stop(): Promise<void> {
    return Promise.resolve();
  }

  async handle(c: Context, rawBody: string): Promise<Response> {
    // ── 署名検証 ──────────────────────────────────────────────
    const timestamp = c.req.header("x-slack-request-timestamp") ?? "";
    const slackSig = c.req.header("x-slack-signature") ?? "";

    const fiveMinutesAgo = Math.floor(Date.now() / 1000) - 300;
    if (Number(timestamp) < fiveMinutesAgo) {
      return c.text("Request too old", 401);
    }

    const expected =
      "v0=" +
      createHmac("sha256", this.signingSecret)
        .update(`v0:${timestamp}:${rawBody}`)
        .digest("hex");

    if (expected !== slackSig) {
      return c.text("Invalid signature", 401);
    }

    const body = JSON.parse(rawBody);

    // ── URL verification (Slack イベント登録時の初回確認) ──────
    if (body.type === "url_verification") {
      return c.json({ challenge: body.challenge });
    }

    // ── Bolt へディスパッチ ────────────────────────────────────
    let resolveAck!: (r: Response) => void;
    const ackPromise = new Promise<Response>((resolve) => {
      resolveAck = resolve;
    });

    const retryNumHeader = c.req.header("x-slack-retry-num");
    const retryReason = c.req.header("x-slack-retry-reason");

    const event: ReceiverEvent = {
      body,
      ack: async () => {
        resolveAck(c.text("", 200));
      },
      ...(retryNumHeader !== undefined && { retryNum: Number(retryNumHeader) }),
      ...(retryReason ? { retryReason } : {}),
    };

    // processEvent は fire-and-forget。
    // Bolt は Events API の ack() をハンドラー実行前に呼ぶため、
    // await すると AI 処理が終わるまで HTTP レスポンスが遅延し Slack が Retry する。
    this.boltApp!.processEvent(event).catch((err) => {
      console.error("[Slack] processEvent error:", (err as Error).message);
    });
    return ackPromise;
  }
}
