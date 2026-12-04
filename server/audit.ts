import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ActivityDay } from "../shared/contracts";
import { lastDays, localDay } from "./util";

export interface AuditRow {
  action: string;
  caller: string;
  project: string | null;
  at: Date;
  day: string;
  reason?: string;
  tool?: string;
}

export function auditPath(vault: string): string {
  return join(vault, ".claude", "om-mcp-audit.jsonl");
}

export function readAudit(vault: string): AuditRow[] {
  let text: string;
  try {
    text = readFileSync(auditPath(vault), "utf8");
  } catch {
    return [];
  }
  const rows: AuditRow[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as Record<string, unknown>;
      const at = new Date(String(r.at ?? ""));
      if (Number.isNaN(at.getTime())) continue;
      rows.push({
        action: String(r.action ?? ""),
        caller: String(r.caller ?? "unknown"),
        project: typeof r.project === "string" ? r.project : null,
        at,
        day: localDay(at),
        reason: typeof r.reason === "string" ? r.reason : undefined,
        tool: typeof r.tool === "string" ? r.tool : undefined,
      });
    } catch {
      // A torn last line while om is writing; skip it.
    }
  }
  return rows;
}

export function activityByDay(rows: AuditRow[], days: number): ActivityDay[] {
  const keys = lastDays(days);
  const map = new Map<string, ActivityDay>(keys.map((d) => [d, { day: d, recall: 0, search: 0, remember: 0, recordWork: 0, refused: 0 }]));
  for (const r of rows) {
    const a = map.get(r.day);
    if (!a) continue;
    if (r.action === "recall") a.recall++;
    else if (r.action === "search" || r.action === "expand") a.search++;
    else if (r.action === "remember") a.remember++;
    else if (r.action === "record_work") a.recordWork++;
    else if (r.action === "refused") a.refused++;
  }
  return keys.map((k) => map.get(k)!);
}

export function activityByProject(rows: AuditRow[], days: number): Map<string, number[]> {
  const keys = lastDays(days);
  const idx = new Map(keys.map((d, i) => [d, i]));
  const out = new Map<string, number[]>();
  for (const r of rows) {
    const i = idx.get(r.day);
    if (i === undefined) continue;
    const p = r.caller;
    const arr = out.get(p) ?? out.set(p, new Array(days).fill(0)).get(p)!;
    arr[i]++;
  }
  return out;
}

// ---------- om-projects.json ----------

/**
 * om-projects.json (project id from the git remote) is a local om patch, not part of
 * obsidian-mind. Stock om uses the repo folder name. Only offer the registry when this vault uses it.
 */
export function registrySupported(vault: string): boolean {
  if (existsSync(registryPath(vault))) return true;
  try {
    return readFileSync(join(vault, ".claude", "scripts", "lib", "mcp-caller.ts"), "utf8").includes("om-projects.json");
  } catch {
    return false;
  }
}

export function registryPath(vault: string): string {
  return join(vault, "om-projects.json");
}

export function readRegistry(vault: string): { remotes: Record<string, string>; raw: Record<string, unknown> } {
  try {
    const raw = JSON.parse(readFileSync(registryPath(vault), "utf8")) as Record<string, unknown>;
    const remotes = (raw.remotes && typeof raw.remotes === "object" ? raw.remotes : {}) as Record<string, string>;
    return { remotes, raw };
  } catch {
    return { remotes: {}, raw: {} };
  }
}

export function writeRegistry(vault: string, remotes: Record<string, string>): void {
  const { raw } = readRegistry(vault);
  const next = { ...raw, remotes };
  const path = registryPath(vault);
  const tmp = path + ".tmp";
  writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", "utf8");
  renameSync(tmp, path);
}
