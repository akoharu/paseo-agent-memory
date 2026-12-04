import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { dataDir } from "./plugin-sync";

/**
 * Proposed memories. om refuses `remember` from a session inside the vault ("the vault does not
 * write to its own memory layer"), so maintenance agents that work in the vault write proposals
 * here instead: one JSON object per line. The user reviews them in the app, and the plugin saves
 * the chosen ones through om (its own client is not inside the vault, so om accepts them).
 */

export const ProposalItem = z.object({
  title: z.string().min(3).max(300),
  body: z.string().min(3).max(8000),
  confidence: z.enum(["verified", "inferred", "unverified"]).default("inferred"),
  verification: z.string().max(1000).optional(),
  scope: z.enum(["general", "platform", "project"]).default("project"),
  generality: z.string().max(1000).optional(),
  projects: z.array(z.string()).optional(),
  platforms: z.array(z.string()).optional(),
  links: z.array(z.string()).optional(),
  supersedes: z.array(z.string()).optional(),
});
export type ProposalItem = z.infer<typeof ProposalItem>;

export type ItemStatus = "new" | "saved" | "duplicate" | "failed" | "skipped";

interface BatchState {
  items: Record<string, { status: ItemStatus; message?: string; edited?: ProposalItem }>;
}

export const proposalsDir = () => join(dataDir(), "proposals");
const doneDir = () => join(proposalsDir(), "done");
const statePath = (id: string) => join(proposalsDir(), `${id}.state.json`);
const SAFE_ID = /^[\w.-]+$/;

/** A fresh, empty proposals file for one agent run. The agent appends JSON lines to it. */
export function newProposalsFile(task: string): string {
  mkdirSync(proposalsDir(), { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const path = join(proposalsDir(), `${stamp}-${task}.jsonl`);
  writeFileSync(path, "");
  return path;
}

function readState(id: string): BatchState {
  try {
    return JSON.parse(readFileSync(statePath(id), "utf8")) as BatchState;
  } catch {
    return { items: {} };
  }
}

function writeState(id: string, state: BatchState): void {
  writeFileSync(statePath(id), JSON.stringify(state, null, 2));
}

export interface Batch {
  id: string;
  task: string;
  createdAt: string;
  items: Array<ProposalItem & { index: number; status: ItemStatus; message: string | null }>;
  invalidLines: number;
}

/** Parse a proposals file. Bad lines are counted, not fatal: an agent may stop mid-line. */
export function parseBatch(id: string, text: string, state: BatchState = { items: {} }): Batch {
  const m = /^(\d{4}-\d{2}-\d{2}T[\d-]+Z)-(.+)$/.exec(id);
  const items: Batch["items"] = [];
  let invalid = 0;
  text.split("\n").forEach((line) => {
    const t = line.trim();
    if (!t) return;
    let parsed: ProposalItem;
    try {
      const r = ProposalItem.safeParse(JSON.parse(t));
      if (!r.success) throw new Error("schema");
      parsed = r.data;
    } catch {
      invalid++;
      return;
    }
    const index = items.length;
    const st = state.items[String(index)];
    items.push({ ...(st?.edited ?? parsed), index, status: st?.status ?? "new", message: st?.message ?? null });
  });
  return {
    id,
    task: m?.[2] ?? "proposals",
    createdAt: m ? m[1]!.replace(/T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/, "T$1:$2:$3.$4Z") : "",
    items,
    invalidLines: invalid,
  };
}

export function listBatches(): Batch[] {
  if (!existsSync(proposalsDir())) return [];
  return readdirSync(proposalsDir())
    .filter((f) => f.endsWith(".jsonl"))
    .sort()
    .reverse()
    .map((f) => {
      const id = f.replace(/\.jsonl$/, "");
      return parseBatch(id, readFileSync(join(proposalsDir(), f), "utf8"), readState(id));
    })
    .filter((b) => b.items.length > 0 || b.invalidLines > 0);
}

function batchOrThrow(id: string): Batch {
  if (!SAFE_ID.test(id)) throw new Error("Invalid batch id.");
  const path = join(proposalsDir(), `${id}.jsonl`);
  if (!existsSync(path)) throw new Error("This batch no longer exists.");
  return parseBatch(id, readFileSync(path, "utf8"), readState(id));
}

/** Change one proposal before it is saved (the user's edit wins over the agent's text). */
export function editItem(id: string, index: number, item: ProposalItem): void {
  batchOrThrow(id);
  const state = readState(id);
  const cur = state.items[String(index)];
  state.items[String(index)] = { status: cur?.status ?? "new", message: cur?.message, edited: ProposalItem.parse(item) };
  writeState(id, state);
}

/** What om said, reduced to a status. These are om's own reply prefixes for `remember`. */
export function classifyOmReply(text: string): { status: ItemStatus; message: string } {
  const lines = text.trim().split("\n").filter((l) => l.trim());
  const first = lines[0] ?? "";
  if (/^Recorded:/.test(first)) {
    // Keep om's warnings: they are advice on the saved memory (for example a missing generality).
    const warnings = lines.slice(lines.findIndex((l) => /^Warnings:/.test(l)) + 1).filter((l) => /^- /.test(l));
    const head = lines.slice(0, 2).join(" · ");
    return { status: "saved", message: warnings.length && lines.some((l) => /^Warnings:/.test(l)) ? `${head} · Warning: ${warnings.map((w) => w.slice(2)).join(" ")}` : head };
  }
  if (/^Not recorded: a near-identical memory already exists/.test(first)) return { status: "duplicate", message: lines.slice(0, 2).join(" ") };
  if (/^Refused/.test(first)) return { status: "failed", message: lines.slice(0, 4).join(" ") };
  return { status: "failed", message: first ? `Unexpected reply from om: ${first.slice(0, 200)}` : "om gave no reply." };
}

/**
 * Save the chosen proposals through om, one call each, and record what happened.
 * `remember` is injected so this stays testable without a running om.
 */
export async function saveItems(
  id: string,
  indexes: number[],
  remember: (args: Record<string, unknown>) => Promise<string>,
): Promise<Array<{ index: number; status: ItemStatus; message: string }>> {
  const batch = batchOrThrow(id);
  const state = readState(id);
  const out: Array<{ index: number; status: ItemStatus; message: string }> = [];
  for (const index of indexes) {
    const item = batch.items.find((i) => i.index === index);
    if (!item || item.status === "saved") continue;
    const { index: _i, status: _s, message: _m, ...args } = item;
    let result: { status: ItemStatus; message: string };
    try {
      result = classifyOmReply(await remember(args));
    } catch (e) {
      result = { status: "failed", message: (e as Error).message };
    }
    state.items[String(index)] = { ...state.items[String(index)], ...result };
    writeState(id, state);
    out.push({ index, ...result });
  }
  return out;
}

/** Mark proposals as not worth saving, with a short reason the review list shows. */
export function skipItems(id: string, indexes: number[], reason: string): void {
  const batch = batchOrThrow(id);
  const state = readState(id);
  for (const index of indexes) {
    const item = batch.items.find((i) => i.index === index);
    if (!item || item.status === "saved") continue;
    state.items[String(index)] = { ...state.items[String(index)], status: "skipped", message: reason.trim() || "Skipped by the user." };
  }
  writeState(id, state);
}

/** Move a batch out of the review list. The files stay in proposals/done. */
export function archiveBatch(id: string): void {
  batchOrThrow(id);
  mkdirSync(doneDir(), { recursive: true });
  renameSync(join(proposalsDir(), `${id}.jsonl`), join(doneDir(), `${id}.jsonl`));
  if (existsSync(statePath(id))) renameSync(statePath(id), join(doneDir(), `${id}.state.json`));
}
