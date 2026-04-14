import { Activity } from "@microsoft/agents-activity";
import { authorizeJWT, type AuthConfiguration } from "@microsoft/agents-hosting";
import { Hono } from "hono";
import { createTeamsAgentApp } from "../lib/teams/app";
import { saveTeamsActivity, saveTeamsConversationReference } from "../lib/teams/activity";
import { logger } from "../lib/logger";

type TeamsAgentSetup = ReturnType<typeof createTeamsAgentApp>;

class HonoAgentResponse {
  private statusCode = 200;
  private headers = new Headers();
  private body: unknown;

  status(code: number): this {
    this.statusCode = code;
    return this;
  }

  setHeader(name: string, value: string): this {
    this.headers.set(name, value);
    return this;
  }

  send(body?: unknown): this {
    this.body = body;
    return this;
  }

  end(): this {
    return this;
  }

  toResponse(): Response {
    if (this.body == null) {
      return new Response("", { status: this.statusCode, headers: this.headers });
    }

    if (typeof this.body === "string" || this.body instanceof ArrayBuffer) {
      return new Response(this.body, { status: this.statusCode, headers: this.headers });
    }

    if (!this.headers.has("content-type")) {
      this.headers.set("content-type", "application/json");
    }
    return new Response(JSON.stringify(this.body), { status: this.statusCode, headers: this.headers });
  }
}

function toAgentRequest(rawRequest: Request, body: Record<string, unknown>) {
  return {
    method: rawRequest.method,
    headers: Object.fromEntries(rawRequest.headers.entries()),
    body,
  };
}

async function authorizeTeamsRequest(
  req: ReturnType<typeof toAgentRequest>,
  authConfig: AuthConfiguration,
): Promise<Response | null> {
  const res = new HonoAgentResponse();
  let nextCalled = false;
  await authorizeJWT(authConfig)(req, res as never, async () => {
    nextCalled = true;
  });
  return nextCalled ? null : res.toResponse();
}

export function createTeamsRouter(teamsSetup: TeamsAgentSetup) {
  const router = new Hono();

  router.post("/", async (c) => {
    if (!teamsSetup) {
      logger.error("Teams integration is not configured.");
      return c.text("Teams integration not configured", 503);
    }

    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) {
      return c.text("Invalid JSON", 400);
    }

    const req = toAgentRequest(c.req.raw, body);
    const authFailure = await authorizeTeamsRequest(req, teamsSetup.authConfig);
    if (authFailure) return authFailure;

    try {
      const activity = Activity.fromObject(body);
      await saveTeamsActivity(activity);
      await saveTeamsConversationReference(activity);
    } catch (err) {
      logger.error(`[Teams] Failed to pre-save activity: ${(err as Error).message}`);
    }

    const res = new HonoAgentResponse();
    await teamsSetup.adapter.process(req, res as never, async (context) => {
      await teamsSetup.app.run(context);
    });

    return res.toResponse();
  });

  return router;
}
