import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileExists } from "./util";

export const OM_CALLER = "paseo-agent-memory";

/**
 * Minimal MCP stdio client for the vault's own `om` server. One process per call:
 * the plugin calls om rarely, and this keeps no state between calls.
 * The server runs with cwd = vault, so its caller identity is the vault itself.
 */
export async function callOm(
  vault: string,
  node: string,
  tool: string,
  args: Record<string, unknown>,
  timeoutMs = 45_000,
): Promise<string> {
  const entry = join(vault, ".claude", "scripts", "om-mcp.mjs");
  if (!fileExists(entry)) throw new Error("The om server was not found in this vault.");
  return new Promise((resolve, reject) => {
    // A fixed caller name, so plugin calls are easy to tell apart in the audit log.
    const child = spawn(node, [entry], { cwd: vault, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, OM_CALLER: OM_CALLER } });
    let buf = "";
    let stderr = "";
    let done = false;
    const finish = (err: Error | null, text?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill("SIGTERM");
      if (err) reject(err);
      else resolve(text ?? "");
    };
    const timer = setTimeout(() => finish(new Error("om did not answer in time.")), timeoutMs);
    const send = (msg: unknown) => child.stdin.write(JSON.stringify(msg) + "\n");

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buf += chunk;
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg: { id?: number; result?: { content?: Array<{ type: string; text?: string }>; isError?: boolean }; error?: { message?: string } };
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id === 1) {
          send({ jsonrpc: "2.0", method: "notifications/initialized" });
          send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: tool, arguments: args } });
        } else if (msg.id === 2) {
          if (msg.error) return finish(new Error(msg.error.message ?? "om returned an error."));
          const text = (msg.result?.content ?? []).map((c) => c.text ?? "").join("\n");
          if (msg.result?.isError) return finish(new Error(text || "om returned an error."));
          finish(null, text);
        }
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (c: string) => {
      stderr = (stderr + c).slice(-2000);
    });
    child.on("error", (e) => finish(new Error("Could not start om: " + e.message)));
    child.on("exit", (code) => {
      if (!done) finish(new Error(`om stopped (code ${code}). ${stderr.trim().split("\n").pop() ?? ""}`.trim()));
    });
    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "paseo-agent-memory", version: "0.1.0" } },
    });
  });
}
