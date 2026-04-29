import { app, type HttpRequest, type HttpResponseInit } from "@azure/functions";
import honoApp from "../index";

const toWebRequest = async (req: HttpRequest): Promise<Request> => {
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  return new Request(req.url, {
    method: req.method,
    headers: req.headers,
    body: hasBody ? await req.arrayBuffer() : undefined,
  });
};

const toAzureResponse = async (res: Response): Promise<HttpResponseInit> => ({
  status: res.status,
  headers: Object.fromEntries(res.headers.entries()),
  body: new Uint8Array(await res.arrayBuffer()),
});

app.http("gateway", {
  methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"],
  authLevel: "anonymous",
  route: "{*path}",
  handler: async (request) => toAzureResponse(await honoApp.fetch(await toWebRequest(request))),
});
