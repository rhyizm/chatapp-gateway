// src/lib/ai/tools/listProjects.ts

import { getProjectsByUserId } from "../../db/projects";

export const ListProjectsSchema = {
  type: "function",
  name: "listProjects",
  description:
    "List projects info for a specific user. Returns a JSON array of project objects.",
  parameters: {
    type: "object",
    properties: {
      userId: {
        type: "string",
        description: "The user ID of the user whose projects are to be listed.",
      },
    },
    required: ["userId"],
    additionalProperties: false,
  },
} as const;

export async function listProjects(params: { userId: string }): Promise<string> {
  if (typeof params.userId !== "string" || params.userId.trim() === "") {
    return "Failed to list projects: userId must be a non-empty string.";
  }
  try {
    const projects = await getProjectsByUserId(params.userId);
    return JSON.stringify(projects);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown error while querying projects.";
    return `Failed to list projects for user ${params.userId}: ${message}`;
  }
}
