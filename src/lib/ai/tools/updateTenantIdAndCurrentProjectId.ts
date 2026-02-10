// src/lib/ai/tools/updateTenantIdAndCurrentProjectId.ts

import { getProjectById, isProjectInTenant } from "../../db/projects";
import { getTenantById } from "../../db/tenants";
import { getUserById, setTenantIdAndCurrentProjectId } from "../../db/users";

export const updateTenantIdAndCurrentProjectIdSchema = {
  type: "function",
  name: "updateTenantIdAndCurrentProjectId",
  description: "Assign a tenant and current project to a user during initial setup.",
  parameters: {
    type: "object",
    properties: {
      userId: {
        type: "string",
        description: "The user ID whose tenant and project will be updated.",
      },
      tenantId: {
        type: "string",
        description: "The tenant ID to assign.",
      },
      currentProjectId: {
        type: "string",
        description: "The current project ID to set.",
      },
    },
    required: ["userId", "tenantId", "currentProjectId"],
    additionalProperties: false,
  },
} as const;

export async function updateTenantIdAndCurrentProjectId(params: {
  userId: string;
  tenantId: string;
  currentProjectId: string;
}): Promise<string> {
  if (typeof params.userId !== "string" || params.userId.trim() === "") {
    return "Failed to update tenant/project: userId must be a non-empty string.";
  }
  if (typeof params.tenantId !== "string" || params.tenantId.trim() === "") {
    return "Failed to update tenant/project: tenantId must be a non-empty string.";
  }
  if (
    typeof params.currentProjectId !== "string" ||
    params.currentProjectId.trim() === ""
  ) {
    return "Failed to update tenant/project: currentProjectId must be a non-empty string.";
  }
  try {
    const user = await getUserById(params.userId);
    if (!user) {
      return `Failed to update tenant/project: user ${params.userId} not found.`;
    }
    const tenant = await getTenantById(params.tenantId);
    if (!tenant) {
      return `Failed to update tenant/project: tenant ${params.tenantId} not found.`;
    }
    const project = await getProjectById(params.currentProjectId);
    if (!project) {
      return `Failed to update tenant/project: project ${params.currentProjectId} not found.`;
    }
    const allowed = await isProjectInTenant(params.tenantId, params.currentProjectId);
    if (!allowed) {
      return `Failed to update tenant/project: project ${params.currentProjectId} is not in tenant ${params.tenantId}.`;
    }
    const updated = await setTenantIdAndCurrentProjectId(
      params.userId,
      params.tenantId,
      params.currentProjectId,
    );
    return JSON.stringify({
      success: updated,
      userId: params.userId,
      tenantId: params.tenantId,
      currentProjectId: params.currentProjectId,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown error while updating tenant/project.";
    return `Failed to update tenant/project for user ${params.userId}: ${message}`;
  }
}
