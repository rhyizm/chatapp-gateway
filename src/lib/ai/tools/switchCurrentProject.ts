// src/lib/ai/tools/switchCurrentProject.ts

import { isProjectInTenant } from "../../db/projects";
import { getUserById, setCurrentProjectId } from "../../db/users";

export const SwitchCurrentProjectSchema = {
  type: "function",
  name: "switchCurrentProject",
  description:
    "Switch the user's current project.",
  parameters: {
    type: "object",
    properties: {
      userId: {
        type: "string",
        description: "The user ID whose current project will be updated.",
      },
      projectId: {
        type: "string",
        description: "The project ID to set as current.",
      },
    },
    required: ["userId", "projectId"],
    additionalProperties: false,
  },
} as const;

export async function switchCurrentProject(params: {
  userId: string;
  projectId: string;
}): Promise<string> {
  if (typeof params.userId !== "string" || params.userId.trim() === "") {
    return "Failed to switch current project: userId must be a non-empty string.";
  }
  if (typeof params.projectId !== "string" || params.projectId.trim() === "") {
    return "Failed to switch current project: projectId must be a non-empty string.";
  }
  try {
    const user = await getUserById(params.userId);
    if (!user) {
      return `Failed to switch current project: user ${params.userId} not found.`;
    }
    if (!user.tenantId) {
      return `Failed to switch current project: user ${params.userId} has no tenant.`;
    }
    const allowed = await isProjectInTenant(user.tenantId, params.projectId);
    if (!allowed) {
      return `Failed to switch current project: project ${params.projectId} is not in tenant ${user.tenantId}.`;
    }
    const updated = await setCurrentProjectId(params.userId, params.projectId);
    return JSON.stringify({
      success: updated,
      userId: params.userId,
      currentProjectId: params.projectId,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown error while updating current project.";
    return `Failed to switch current project for user ${params.userId}: ${message}`;
  }
}
