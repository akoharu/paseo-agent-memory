import { createHash } from "node:crypto";
import { platform } from "node:os";
import { delimiter, join } from "node:path";
import type { SyncTime } from "../shared/contracts";
import { fileExists, run } from "./util";

/**
 * The Linux schedule: a marked block in the user's crontab, one block per job label.
 * Every line outside our block stays byte for byte as it was, except a line the user asks to turn off.
 */

const begin = (label: string) => `# >>> ${label} (Agent memory Paseo plugin) >>>`;
const end = (label: string) => `# <<< ${label} <<<`;
/** Prefix of a turned-off line. It keeps the times, so the job can be turned on again. */
const OFF = "#off ";

export interface CronBlock {
  times: SyncTime[];
  enabled: boolean;
  command: string;
}

const shq = (v: string) => `'${v.replace(/'/g, `'\\''`)}'`;

/** The command part of a cron line. cron reads "%" as a line break, so it needs a backslash. */
export function cronCommand(program: string[], logPath: string): string {
  return `${program.map(shq).join(" ")} >> ${shq(logPath)} 2>&1`.replace(/%/g, "\\%");
}

/** One line per minute value: "17 * * * *" for every hour, or "0 9,18 * * *". */
export function cronLines(times: SyncTime[], command: string): string[] {
  const byMinute = new Map<number, Set<number>>();
  for (const t of times) byMinute.set(t.minute, (byMinute.get(t.minute) ?? new Set()).add(t.hour));
  return [...byMinute.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([minute, hours]) => `${minute} ${hours.size === 24 ? "*" : [...hours].sort((a, b) => a - b).join(",")} * * * ${command}`);
}

function blockRange(lines: string[], label: string): [number, number] | null {
  const from = lines.indexOf(begin(label));
  if (from < 0) return null;
  const to = lines.indexOf(end(label), from);
  if (to < 0) throw new Error(`The crontab block "${label}" has no end line. Fix it with "crontab -e", then try again.`);
  return [from, to];
}

export function parseBlock(text: string, label: string): CronBlock | null {
  const lines = text.split("\n");
  const range = blockRange(lines, label);
  if (!range) return null;
  const times: SyncTime[] = [];
  let enabled = false;
  let command = "";
  for (const raw of lines.slice(range[0] + 1, range[1])) {
    const off = raw.startsWith(OFF);
    const m = /^(\d+) (\*|[\d,]+) \* \* \* (.+)$/.exec(off ? raw.slice(OFF.length) : raw);
    if (!m) continue;
    if (!off) enabled = true;
    command = m[3]!;
    const hours = m[2] === "*" ? Array.from({ length: 24 }, (_, h) => h) : m[2]!.split(",").map(Number);
    for (const hour of hours) times.push({ hour, minute: Number(m[1]) });
  }
  times.sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute));
  return { times, enabled, command };
}

/** The crontab text with this label's block replaced (or added at the end). */
export function withBlock(text: string, label: string, cronJobLines: string[], enabled: boolean): string {
  const block = [begin(label), ...cronJobLines.map((l) => (enabled ? l : OFF + l)), end(label)];
  const lines = text.split("\n");
  const range = blockRange(lines, label);
  if (range) {
    lines.splice(range[0], range[1] - range[0] + 1, ...block);
    return lines.join("\n");
  }
  const base = text === "" || text.endsWith("\n") ? text : text + "\n";
  return `${base}${block.join("\n")}\n`;
}

// ---------- lines that are not ours ----------

export interface CronLine {
  /** Stable id made from the line itself. */
  id: string;
  line: string;
  enabled: boolean;
}

const lineId = (line: string) => "cron-" + createHash("sha256").update(line).digest("hex").slice(0, 10);
export const isCronLineId = (label: string) => /^cron-[0-9a-f]{10}$/.test(label);

/** Job lines outside every plugin block: active ones, and ones the plugin turned off. */
export function foreignLines(text: string): CronLine[] {
  const out: CronLine[] = [];
  let inBlock = false;
  for (const raw of text.split("\n")) {
    if (/^# >>> .* \(Agent memory Paseo plugin\) >>>$/.test(raw)) inBlock = true;
    else if (/^# <<< .* <<<$/.test(raw)) inBlock = false;
    else if (!inBlock) {
      const enabled = !raw.startsWith(OFF);
      const line = enabled ? raw : raw.slice(OFF.length);
      if (/^\s*(@\w+|[\d*])/.test(line)) out.push({ id: lineId(line), line, enabled });
    }
  }
  return out;
}

export function withForeignLine(text: string, id: string, enabled: boolean): string {
  const hit = foreignLines(text).find((l) => l.id === id);
  if (!hit) throw new Error("That cron line is not in the crontab any more.");
  if (hit.enabled === enabled) return text;
  const [from, to] = enabled ? [OFF + hit.line, hit.line] : [hit.line, OFF + hit.line];
  return text
    .split("\n")
    .map((l) => (l === from ? to : l))
    .join("\n");
}

// ---------- the crontab command ----------

export function cronSupported(): boolean {
  return platform() === "linux" && (process.env.PATH ?? "").split(delimiter).some((d) => d && fileExists(join(d, "crontab")));
}

/** Reads the crontab. Any error except "no crontab yet" throws, so a write never starts from a wrong empty text. */
export async function readCrontab(): Promise<string> {
  const r = await run("crontab", ["-l"]);
  if (r.code === 0) return r.stdout;
  if (/no crontab for/i.test(r.stderr)) return "";
  throw new Error("Could not read the crontab: " + (r.stderr.trim() || `exit ${r.code}`));
}

export async function writeCrontab(text: string): Promise<void> {
  const r = await run("crontab", ["-"], { input: text });
  if (r.code !== 0) throw new Error("Could not write the crontab: " + (r.stderr.trim() || `exit ${r.code}`));
}
