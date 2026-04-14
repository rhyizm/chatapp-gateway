export type RetrievalDataSource = "sharePoint" | "oneDriveBusiness" | "externalItem";

export interface RetrievalRequest {
  queryString: string;
  dataSource: RetrievalDataSource;
  filterExpression?: string;
  resourceMetadata?: string[];
  maximumNumberOfResults?: number;
}

export interface RetrievalExtract {
  text: string;
  relevanceScore?: number;
}

export interface RetrievalHit {
  webUrl?: string;
  extracts?: RetrievalExtract[];
  resourceType?: string;
  resourceMetadata?: Record<string, unknown>;
}

export interface RetrievalResponse {
  retrievalHits?: RetrievalHit[];
}

export async function retrieveMicrosoft365GroundingData(
  accessToken: string,
  request: RetrievalRequest,
): Promise<RetrievalResponse> {
  const res = await fetch("https://graph.microsoft.com/v1.0/copilot/retrieval", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      queryString: request.queryString.slice(0, 1500),
      dataSource: request.dataSource,
      ...(request.filterExpression ? { filterExpression: request.filterExpression } : {}),
      resourceMetadata: request.resourceMetadata ?? ["title", "author"],
      maximumNumberOfResults: Math.min(Math.max(request.maximumNumberOfResults ?? 10, 1), 25),
    }),
  });

  if (!res.ok) {
    throw new Error(`Retrieval API failed: ${res.status} ${await res.text()}`);
  }

  return res.json();
}
