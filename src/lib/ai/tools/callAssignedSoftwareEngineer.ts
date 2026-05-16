export const callAssignedSoftwareEngineerSchema = {
  type: "function",
  name: "callAssignedSoftwareEngineer",
  description:
    "Calls the assigned software engineer to assign some works.",
  parameters: {
    type: "object",
    properties: {
      projectRoot: {
        type: "string",
        description: "Absolute path to the project root directory.",
      },
      workDescription: {
        type: "string",
        description: "Description of the work to be assigned.",
      },
    },
    required: ["projectRoot", "workDescription"],
    additionalProperties: false,
  },
} as const;

function coerceProjectRoot(value: unknown): string | null {
  if (typeof value === "string") {
    return value;
  }
  if (value && typeof value === "object" && "root" in value) {
    const root = (value as { root?: unknown }).root;
    if (typeof root === "string") {
      return root;
    }
  }
  return null;
}

async function getCodex() {
  const { Codex } = await import("@openai/codex-sdk");
  return new Codex();
}

export async function callAssignedSoftwareEngineer(params: {
  projectRoot: string;
  workDescription: string;
}): Promise<string> {
  const projectRoot = coerceProjectRoot(params.projectRoot);
  if (!projectRoot) {
    return "Failed to call assigned software engineer: projectRoot must be a string path.";
  }
  if (typeof params.workDescription !== "string" || params.workDescription.trim() === "") {
    return "Failed to call assigned software engineer: workDescription must be a non-empty string.";
  }
  try {
    const codex = await getCodex();
    const thread = codex.startThread({ workingDirectory: projectRoot });
    const turn = await thread.run(params.workDescription);
    return turn.finalResponse.trim();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown error while running codex.";
    return `Failed to call assigned software engineer for ${params.projectRoot}: ${message}`;
  }
}
