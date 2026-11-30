import * as fs from "node:fs";
import * as path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const POLL_MS = 50;

export default function subagentSteer(pi: ExtensionAPI) {
  const steerDir = process.env.SUBAGENT_STEER_DIR;
  if (!steerDir) return;
  delete process.env.SUBAGENT_STEER_DIR;

  const closedDir = `${steerDir}.closed`;
  const handled = new Set<string>();
  let closed = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  const poll = (ctx: ExtensionContext) => {
    if (closed || ctx.isIdle()) return;

    let entries: string[];
    try {
      entries = fs.readdirSync(steerDir).filter((name) => name.endsWith(".msg")).sort();
    } catch {
      return;
    }

    for (const name of entries) {
      if (handled.has(name)) continue;
      if (closed || ctx.isIdle()) return;
      const id = name.slice(0, -".msg".length);
      let text: string;
      try {
        text = fs.readFileSync(path.join(steerDir, name), "utf8");
      } catch {
        continue;
      }

      handled.add(name);
      pi.sendUserMessage(text, { deliverAs: "steer" });
      writeAck(steerDir, id, "ok\taccepted");
    }
  };

  const close = () => {
    if (closed) return;
    closed = true;
    if (timer) {
      clearInterval(timer);
      timer = undefined;
    }

    try {
      fs.renameSync(steerDir, closedDir);
    } catch {
      // Already closed or missing.
    }

    let entries: string[];
    try {
      entries = fs.readdirSync(closedDir).filter((name) => name.endsWith(".msg")).sort();
    } catch {
      return;
    }

    for (const name of entries) {
      if (handled.has(name)) continue;
      handled.add(name);
      const id = name.slice(0, -".msg".length);
      writeAck(closedDir, id, "err\tturn already finished");
    }
  };

  pi.on("agent_start", (_event, ctx) => {
    if (closed) return;
    poll(ctx);
    if (!timer) {
      timer = setInterval(() => poll(ctx), POLL_MS);
      timer.unref();
    }
  });

  pi.on("agent_settled", (_event, ctx) => {
    close();
    if (ctx.hasPendingMessages()) {
      console.error("subagent-steer: warning: run settled with undelivered queued messages");
    }
  });

  pi.on("session_shutdown", () => {
    close();
  });
}

function writeAck(dir: string, id: string, line: string): void {
  const tmp = path.join(dir, `${id}.ack.tmp`);
  const ack = path.join(dir, `${id}.ack`);
  try {
    fs.writeFileSync(tmp, `${line}\n`, { mode: 0o600 });
    fs.renameSync(tmp, ack);
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // Ignore cleanup errors if the directory was already removed or closed.
    }
  }
}
