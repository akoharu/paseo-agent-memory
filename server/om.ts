import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileExists } from "./util";

/** A fixed caller name, so plugin calls are easy to tell apart in the audit log. */
export const OM_CALLER = "paseo-agent-memory";

export interface OmSession {
  call(tool: string, args: Record<string, unknown>, timeoutMs?: number): Promise<string>;
  close(): void;
}

/**
 * Minimal MCP stdio client for the vault's own `om` server. The client declares no MCP roots,
 * so om does not treat it as a session inside the vault and accepts `remember`.
 * One session can make several calls; the first call pays om's start-up (several seconds).
 */
export function openOm(vault: string, node: string): Promise<OmSession> {
  const entry = join(vault, ".claude", "scripts", "om-mcp.mjs");
  if (!fileExists(entry)) return Promise.reject(new Error("The om server was not found in this vault."));
  const child = spawn(node, [entry], { cwd: vault, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, OM_CALLER } });
  let nextId = 1;
  let buf = "";
  let stderr = "";
  let closed = false;
  const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }>();
  const send = (msg: unknown) => child.stdin.write(JSON.stringify(msg) + "\n");
  const failAll = (e: Error) => {
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      p.reject(e);
    }
    pending.clear();
  };
  const request = (method: string, params: unknown, timeoutMs: number) =>
    new Promise<unknown>((resolve, reject) => {
      if (closed) return reject(new Error("om is closed."));
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("om did not answer in time."));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      send({ jsonrpc: "2.0", id, method, params });
    });

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buf += chunk;
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg: { id?: number; result?: unknown; error?: { message?: string } };
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      const p = msg.id === undefined ? undefined : pending.get(msg.id);
      if (!p) continue;
      pending.delete(msg.id!);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(msg.error.message ?? "om returned an error."));
      else p.resolve(msg.result);
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (c: string) => {
    stderr = (stderr + c).slice(-2000);
  });
  child.on("error", (e) => failAll(new Error("Could not start om: " + e.message)));
  child.on("exit", (code) => {
    closed = true;
    failAll(new Error(`om stopped (code ${code}). ${stderr.trim().split("\n").pop() ?? ""}`.trim()));
  });

  const session: OmSession = {
    async call(tool, args, timeoutMs = 60_000) {
      const result = (await request("tools/call", { name: tool, arguments: args }, timeoutMs)) as {
        content?: Array<{ type: string; text?: string }>;
        isError?: boolean;
      };
      const text = (result?.content ?? []).map((c) => c.text ?? "").join("\n");
      if (result?.isError) throw new Error(text || "om returned an error.");
      return text;
    },
    close() {
      closed = true;
      child.kill("SIGTERM");
    },
  };

  return request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "paseo-agent-memory", version: "0.3.0" } }, 45_000).then(
    () => {
      send({ jsonrpc: "2.0", method: "notifications/initialized" });
      return session;
    },
    (e: Error) => {
      session.close();
      throw e;
    },
  );
}

/** One call in a fresh session. */
export async function callOm(vault: string, node: string, tool: string, args: Record<string, unknown>, timeoutMs = 45_000): Promise<string> {
  const om = await openOm(vault, node);
  try {
    return await om.call(tool, args, timeoutMs);
  } finally {
    om.close();
  }
}
