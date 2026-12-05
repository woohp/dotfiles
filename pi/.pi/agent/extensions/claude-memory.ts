// Shares Claude Code's auto-memory (~/.claude/projects/<slug>/memory/) with pi, read-only.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Claude Code loads only the first 200 lines of MEMORY.md.
const MAX_INDEX_LINES = 200;

export default function (pi: ExtensionAPI) {
  let memoryDir: string | undefined;

  pi.on("session_start", (_event, ctx) => {
    memoryDir = join(homedir(), ".claude", "projects", slug(projectRoot(ctx.cwd)), "memory");
  });

  pi.on("before_agent_start", (event) => {
    if (!memoryDir) return;
    const index = readIndex(memoryDir);
    if (index === undefined) {
      delete event.systemPromptOptions.sections["claude-memory"];
      return;
    }
    event.systemPromptOptions.sections["claude-memory"] = `These are memories Claude Code saved about the user and this project. The index below links to memory files in ${memoryDir}; read one when its description looks relevant. Treat them as background that was true when written, verify named files or flags before relying on them, and do not modify these files.

${index}`;
  });
}

// Claude Code keys memory by the main git repo root, so worktrees and subdirectories share it.
function projectRoot(cwd: string): string {
  try {
    const commonDir = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return dirname(commonDir);
  } catch {
    return cwd;
  }
}

function slug(path: string): string {
  return path.replace(/[^a-zA-Z0-9]/g, "-");
}

function readIndex(dir: string): string | undefined {
  try {
    return readFileSync(join(dir, "MEMORY.md"), "utf8").split("\n").slice(0, MAX_INDEX_LINES).join("\n").trim();
  } catch {
    return undefined;
  }
}
