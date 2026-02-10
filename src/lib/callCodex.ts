
import { execFileSync } from "node:child_process";

export function callCodex(params: {
  projectRoot: string,
  input: string,
  resume?: boolean,
}): string {
  const args = ["exec"];
  if (params.resume) {
    args.push("resume", "--last", params.input);
  } else {
    args.push("--full-auto", "--skip-git-repo-check", params.input);
  }
  try {
    const output = execFileSync(
      "codex",
      args,
      { cwd: params.projectRoot, encoding: "utf8" },
    );
    return output.trim();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown error while running codex.";
    return `Failed to call assigned software engineer for ${params.projectRoot}: ${message}`;
  }
}