import { readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { expandHome, fileExists, listDirs, run } from "./util";

export function isVault(p: string): boolean {
  return !!p && fileExists(join(p, "vault-manifest.json"));
}

/** Look for obsidian-mind vaults in the usual places. */
export function findVaults(): string[] {
  const home = homedir();
  const roots = [join(home, "Obsidian"), join(home, "Documents", "Obsidian"), join(home, "Documents"), home];
  const out = new Set<string>();
  for (const r of roots) {
    if (isVault(r)) out.add(r);
    for (const d of listDirs(r)) if (isVault(d)) out.add(d);
  }
  return [...out];
}

/**
 * Read how Claude Code starts the om server (~/.claude.json). Its node binary and
 * vault path are the ones agents already use, so they are the best defaults.
 */
export function omRegistration(): { node: string; vault: string } | null {
  try {
    const cfg = JSON.parse(readFileSync(join(homedir(), ".claude.json"), "utf8")) as {
      mcpServers?: Record<string, { command?: string; args?: string[] }>;
    };
    for (const server of Object.values(cfg.mcpServers ?? {})) {
      const entry = (server.args ?? []).find((a) => a.endsWith("/.claude/scripts/om-mcp.mjs"));
      if (entry && server.command) return { node: server.command, vault: dirname(dirname(dirname(entry))) };
    }
  } catch {
    /* no Claude Code config */
  }
  return null;
}

export function resolveVault(setting: string): string {
  if (setting) return expandHome(setting);
  const reg = omRegistration();
  if (reg && isVault(reg.vault)) return reg.vault;
  return findVaults()[0] ?? "";
}

function versionOf(path: string): number[] {
  const m = /v?(\d+)\.(\d+)\.(\d+)/.exec(path);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
}

const cmp = (a: number[], b: number[]) => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!;

/** om needs Node 24 or newer (its SQLite binary crashes on older Node). Prefer the newest found. */
export async function resolveNode(setting: string): Promise<{ path: string; version: string }> {
  const candidates: string[] = [];
  if (setting) candidates.push(expandHome(setting));
  const reg = omRegistration();
  if (reg) candidates.push(reg.node);
  const nvm = join(homedir(), ".nvm", "versions", "node");
  try {
    for (const v of readdirSync(nvm).sort((a, b) => cmp(versionOf(b), versionOf(a)))) candidates.push(join(nvm, v, "bin", "node"));
  } catch {
    /* no nvm */
  }
  candidates.push("/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node");
  for (const c of candidates) {
    if (!fileExists(c)) continue;
    const r = await run(c, ["--version"]);
    if (r.code !== 0) continue;
    const version = r.stdout.trim();
    if (setting || versionOf(version)[0]! >= 24) return { path: c, version };
  }
  return { path: "", version: "" };
}
