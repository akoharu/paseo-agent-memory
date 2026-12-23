import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join } from "node:path";
import type { Scheduler, SyncRun, SyncTime } from "../shared/contracts";
import { cronCommand, cronLines, cronSupported, foreignLines, isCronLineId, parseBlock, readCrontab, withBlock, withForeignLine, writeCrontab } from "./cron";
import { cleanRemote, expandHome, fileExists, resolveIn, run, tildify } from "./util";

const AGENTS_DIR = join(homedir(), "Library", "LaunchAgents");
const uid = (): number => (typeof process.getuid === "function" ? process.getuid() : 0);

export interface SyncConfig {
  vault: string;
  label: string;
  scriptPath: string;
  logPath: string;
  /** Branch the sync pushes, when it is not the vault's own branch (a second device). */
  pushBranch?: string;
}

export function scheduler(): Scheduler {
  if (platform() === "darwin") return "launchd";
  return cronSupported() ? "cron" : "none";
}
const launchdSupported = () => scheduler() === "launchd";
const NO_SCHEDULER = "Scheduling needs launchd (macOS) or cron (Linux). On Linux, install cron first.";

export function plistPathFor(label: string): string {
  return join(AGENTS_DIR, label + ".plist");
}

type Plist = Record<string, unknown>;

async function readPlist(path: string): Promise<Plist | null> {
  if (!fileExists(path)) return null;
  const r = await run("/usr/bin/plutil", ["-convert", "json", "-o", "-", path]);
  if (r.code !== 0) return null;
  try {
    return JSON.parse(r.stdout) as Plist;
  } catch {
    return null;
  }
}

async function writePlist(path: string, data: Plist): Promise<void> {
  mkdirSync(dirname(path), { recursive: true });
  const tmpJson = path + ".json.tmp";
  const tmpPlist = path + ".tmp";
  writeFileSync(tmpJson, JSON.stringify(data), "utf8");
  const r = await run("/usr/bin/plutil", ["-convert", "xml1", "-o", tmpPlist, tmpJson]);
  try {
    unlinkSync(tmpJson);
  } catch {
    /* ignore */
  }
  if (r.code !== 0) throw new Error("Could not write the launchd file: " + (r.stderr || r.stdout).trim());
  renameSync(tmpPlist, path);
}

/** A script outside the vault that runs git on it, for example a hand-written merge or push job. */
export function scriptSyncsVault(path: string, vault: string): boolean {
  let text = "";
  try {
    if (statSync(path).size > 256 * 1024) return false;
    text = readFileSync(path, "utf8");
  } catch {
    return false;
  }
  const rest = vault.startsWith(homedir() + "/") ? vault.slice(homedir().length) : null;
  const spellings = [vault, ...(rest ? ["$HOME" + rest, "${HOME}" + rest, "~" + rest] : [])];
  return spellings.some((s) => text.includes(s)) && /\bgit\b[^\n]*\b(commit|merge|push)\b/.test(text);
}

/** Absolute paths in a cron line or a plist, with "$HOME" and "~" filled in. */
const pathsIn = (text: string) => (text.replace(/\$\{?HOME\}?|(?<=^|[\s"'>])~(?=\/)/g, homedir()).match(/\/[^\s"'<>|;&]+/g) ?? []);

const cronLineSyncs = (line: string, vault: string) =>
  pathsIn(line).some((p) => p === vault || p.startsWith(vault + "/") || scriptSyncsVault(p, vault));

/**
 * Find launchd jobs or cron lines that run a script inside the vault, or a script that syncs it. Used when no
 * label is set, so the plugin can adopt an existing job instead of creating a second one.
 */
export async function findVaultJobs(vault: string): Promise<string[]> {
  if (scheduler() === "cron") return foreignLines(await readCrontab()).filter((l) => cronLineSyncs(l.line, vault)).map((l) => l.id);
  if (!launchdSupported()) return [];
  let files: string[] = [];
  try {
    files = readdirSync(AGENTS_DIR).filter((f) => f.endsWith(".plist"));
  } catch {
    return [];
  }
  const found: string[] = [];
  const outside: string[] = [];
  for (const f of files) {
    let text = "";
    try {
      text = readFileSync(join(AGENTS_DIR, f), "utf8");
    } catch {
      continue;
    }
    const label = f.replace(/\.plist$/, "");
    if (text.includes(vault)) found.push(label);
    else if ([...text.matchAll(/<string>(\/[^<]+)<\/string>/g)].some((m) => scriptSyncsVault(m[1]!, vault))) outside.push(label);
  }
  return [...found, ...outside];
}

/** What to call a job in the UI: the launchd label, or the cron line. */
export async function jobName(label: string): Promise<string> {
  if (!isCronLineId(label)) return label;
  const line = foreignLines(await readCrontab()).find((l) => l.id === label)?.line ?? label;
  const short = line.split(homedir()).join("~");
  return short.length > 100 ? short.slice(0, 99) + "…" : short;
}

function timesFromPlist(p: Plist | null): SyncTime[] {
  const raw = p?.StartCalendarInterval;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const out: SyncTime[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const hour = typeof o.Hour === "number" ? o.Hour : 0;
    const minute = typeof o.Minute === "number" ? o.Minute : 0;
    out.push({ hour, minute });
  }
  return out.sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute));
}

async function launchctlState(label: string): Promise<{ loaded: boolean; running: boolean; lastExit: number | null; disabled: boolean }> {
  const r = await run("/bin/launchctl", ["print", `gui/${uid()}/${label}`]);
  const loaded = r.code === 0;
  const state = /^\s*state = (\S+)/m.exec(r.stdout)?.[1] ?? "";
  const exit = /last exit code = (-?\d+)/.exec(r.stdout)?.[1];
  const d = await run("/bin/launchctl", ["print-disabled", `gui/${uid()}`]);
  const disabled = new RegExp(`"${label.replace(/\./g, "\\.")}" => (true|disabled)`).test(d.stdout);
  return { loaded, running: state === "running", lastExit: exit === undefined ? null : Number(exit), disabled };
}

export function scriptFor(cfg: SyncConfig): string {
  return cfg.scriptPath ? resolveIn(cfg.vault, cfg.scriptPath) : "";
}

/** The script an existing launchd job runs: the last ProgramArguments entry that is a file. */
export async function jobScript(label: string): Promise<string> {
  if (!label) return "";
  if (scheduler() === "cron") {
    const text = await readCrontab();
    const command = isCronLineId(label) ? foreignLines(text).find((l) => l.id === label)?.line : parseBlock(text, label)?.command;
    return pathsIn(command ?? "").find((p) => /\.(sh|bash)$/.test(p) && fileExists(p)) ?? "";
  }
  const p = await readPlist(plistPathFor(label));
  const args = Array.isArray(p?.ProgramArguments) ? (p!.ProgramArguments as unknown[]).map(String) : [];
  for (let i = args.length - 1; i >= 0; i--) if (args[i]!.startsWith("/") && fileExists(args[i]!)) return args[i]!;
  return "";
}

/** How launchd should start a script: shell scripts through bash, anything else directly (it must be executable). */
function programFor(script: string): string[] {
  return /\.(sh|bash)$/.test(script) ? ["/bin/bash", script] : [script];
}

export function logFor(cfg: SyncConfig, plist?: Plist | null): string {
  if (cfg.logPath) return expandHome(cfg.logPath);
  const fromPlist = plist?.StandardOutPath;
  if (typeof fromPlist === "string" && fromPlist) return fromPlist;
  const dir = platform() === "darwin" ? join(homedir(), "Library", "Logs") : join(homedir(), ".local", "state", "agent-memory");
  return join(dir, (cfg.label || "agent-memory-sync") + ".log");
}

/** Log path as launchd writes it: settings first, then the job's own StandardOutPath. */
export async function resolveLogPath(cfg: SyncConfig): Promise<string> {
  return logFor(cfg, cfg.label ? await readPlist(plistPathFor(cfg.label)) : null);
}

/** Group log lines into runs. A run starts after a gap of more than 10 minutes. */
export function parseRuns(logText: string, limit: number): SyncRun[] {
  const lines = logText.split("\n").filter((l) => l.trim());
  const runs: Array<{ start: Date; lines: string[] }> = [];
  let last: Date | null = null;
  for (const line of lines) {
    const ts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{4})\s/.exec(line)?.[1];
    const at = ts ? new Date(ts.replace(/([+-]\d{2})(\d{2})$/, "$1:$2")) : null;
    if (at && (!last || at.getTime() - last.getTime() > 10 * 60_000)) {
      runs.push({ start: at, lines: [] });
    }
    if (at) last = at;
    if (runs.length === 0) runs.push({ start: at ?? new Date(0), lines: [] });
    runs[runs.length - 1]!.lines.push(ts ? line.slice(ts.length).trim() : line.trim());
  }
  return runs
    .slice(-limit)
    .reverse()
    .map((r) => {
      const failed = r.lines.find((l) => l.startsWith("FAILED"));
      const pushed = r.lines.map((l) => /^pushed (\w+)/.exec(l)?.[1]).find(Boolean) ?? null;
      const summary = failed
        ? failed.replace(/^FAILED:\s*/, "Failed: ")
        : pushed
          ? r.lines.find((l) => l.startsWith("committed")) ?? "Pushed"
          : r.lines.includes("nothing to push")
            ? "No changes to push"
            : r.lines[r.lines.length - 1] ?? "";
      return { startedAt: r.start.toISOString(), ok: !failed, lines: r.lines.slice(0, 40), commit: pushed, summary };
    });
}

function tailFile(path: string, maxBytes: number): string {
  try {
    const size = statSync(path).size;
    const buf = readFileSync(path);
    return buf.subarray(Math.max(0, size - maxBytes)).toString("utf8");
  } catch {
    return "";
  }
}

export async function gitState(vault: string, pushBranch?: string) {
  const g = (args: string[]) => run("/usr/bin/git", ["-C", vault, ...args]);
  const [branch, status, ahead, last, remote] = await Promise.all([
    g(["rev-parse", "--abbrev-ref", "HEAD"]),
    g(["status", "--porcelain"]),
    g(["rev-list", "--count", `${pushBranch ? `refs/remotes/origin/${pushBranch}` : "@{u}"}..HEAD`]),
    g(["log", "-1", "--format=%h%x09%cI%x09%s"]),
    g(["remote", "get-url", "origin"]),
  ]);
  const [hash = "", at = "", subject = ""] = last.stdout.trim().split("\t");
  return {
    branch: branch.stdout.trim(),
    uncommitted: status.stdout.split("\n").filter((l) => l.trim()).length,
    unpushed: ahead.code === 0 ? Number(ahead.stdout.trim()) || 0 : 0,
    lastCommit: hash ? `${hash} ${subject}` : "",
    lastCommitAt: at,
    remote: remote.code === 0 ? cleanRemote(remote.stdout) : "",
  };
}

/** cron does not say if a job runs. The plugin's script holds a lock folder next to it while it runs. */
function lockHeld(cfg: SyncConfig): boolean {
  const script = scriptFor(cfg);
  if (!script) return false;
  try {
    return Date.now() - statSync(join(dirname(script), "sync.lock")).mtimeMs < 60 * 60_000;
  } catch {
    return false;
  }
}

export async function syncStatus(cfg: SyncConfig) {
  const kind = scheduler();
  const supported = kind !== "none";
  const plistPath = !cfg.label ? "" : kind === "launchd" ? plistPathFor(cfg.label) : kind === "cron" ? "crontab" : "";
  const plist = cfg.label && kind === "launchd" ? await readPlist(plistPath) : null;
  const block = cfg.label && kind === "cron" ? parseBlock(await readCrontab(), cfg.label) : null;
  const state =
    cfg.label && kind === "launchd"
      ? await launchctlState(cfg.label)
      : { loaded: block?.enabled ?? false, running: lockHeld(cfg), lastExit: null, disabled: false };
  const script = scriptFor(cfg);
  const logPath = logFor(cfg, plist);
  let problem: string | null = null;
  if (!supported) problem = NO_SCHEDULER;
  else if (!cfg.label) problem = "No sync job is set. Pick a job label in settings.";
  else if (!script) problem = "Sync is not set up yet. Open Settings > Sync to back up the vault.";
  else if (!fileExists(script)) problem = "The sync script was not found.";
  return {
    supported,
    scheduler: kind,
    label: cfg.label,
    plistPath,
    installed: plist !== null || block !== null,
    loaded: state.loaded && !state.disabled,
    running: state.running,
    lastExitCode: state.lastExit,
    times: block ? block.times : timesFromPlist(plist),
    scriptPath: script,
    scriptExists: fileExists(script),
    logPath,
    runs: parseRuns(tailFile(logPath, 64 * 1024), 12),
    git: await gitState(cfg.vault, cfg.pushBranch),
    problem,
  };
}

export async function saveSchedule(cfg: SyncConfig, enabled: boolean, times: SyncTime[]): Promise<string> {
  const kind = scheduler();
  if (kind === "none") throw new Error(NO_SCHEDULER);
  if (!cfg.label) throw new Error("Set a job label in settings first.");
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(cfg.label)) throw new Error("The job label can use letters, numbers, dots, dashes, and underscores only.");
  const script = scriptFor(cfg);
  if (!script) throw new Error("Choose your sync script first.");
  if (!fileExists(script)) throw new Error(`The sync script was not found: ${script}`);
  const unique = [...new Map(times.map((t) => [t.hour * 60 + t.minute, t])).values()].sort(
    (a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute),
  );
  if (kind === "cron") {
    const logPath = logFor(cfg);
    mkdirSync(dirname(logPath), { recursive: true });
    const text = await readCrontab();
    await writeCrontab(withBlock(text, cfg.label, cronLines(unique, cronCommand(programFor(script), logPath)), enabled));
    return savedMessage(enabled, unique);
  }
  const path = plistPathFor(cfg.label);
  const current = (await readPlist(path)) ?? {};
  const logPath = logFor(cfg, current);
  const next: Plist = {
    ...current,
    Label: cfg.label,
    // Keep the job's own command when it already runs this script; otherwise run the chosen script.
    ProgramArguments:
      Array.isArray(current.ProgramArguments) && (current.ProgramArguments as unknown[]).map(String).includes(script)
        ? current.ProgramArguments
        : programFor(script),
    StandardOutPath: current.StandardOutPath ?? logPath,
    StandardErrorPath: current.StandardErrorPath ?? logPath,
  };
  if (unique.length > 0) {
    const entries = unique.map((t) => ({ Hour: t.hour, Minute: t.minute }));
    next.StartCalendarInterval = entries.length === 1 ? entries[0] : entries;
  } else {
    delete next.StartCalendarInterval;
  }
  await writePlist(path, next);

  const target = `gui/${uid()}/${cfg.label}`;
  // Reload so launchd reads the new times. bootout fails when the job is not loaded; that is fine.
  await run("/bin/launchctl", ["bootout", target]);
  if (!enabled) {
    await run("/bin/launchctl", ["disable", target]);
    return savedMessage(false, unique);
  }
  await run("/bin/launchctl", ["enable", target]);
  const boot = await run("/bin/launchctl", ["bootstrap", `gui/${uid()}`, path]);
  if (boot.code !== 0) throw new Error("launchd did not load the job: " + (boot.stderr || boot.stdout).trim());
  return savedMessage(true, unique);
}

function savedMessage(enabled: boolean, times: SyncTime[]): string {
  if (!enabled) return times.length ? "Schedule saved. The job is turned off." : "The job is turned off.";
  if (!times.length) return "Saved with no times. The job only runs when you press Run now.";
  const minutes = new Set(times.map((t) => t.minute));
  if (times.length === 24 && minutes.size === 1) return `Schedule saved: every hour at :${String(times[0]!.minute).padStart(2, "0")}.`;
  return `Schedule saved: ${times.map(fmt).join(", ")}.`;
}

const fmt = (t: SyncTime) => `${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}`;

export async function runNow(cfg: SyncConfig): Promise<string> {
  const state = cfg.label && launchdSupported() ? await launchctlState(cfg.label) : null;
  if (state?.running || (!state && lockHeld(cfg))) return "A sync is already running.";
  if (state?.loaded && !state.disabled) {
    const r = await run("/bin/launchctl", ["kickstart", `gui/${uid()}/${cfg.label}`]);
    if (r.code === 0) return "Sync started.";
  }
  // Not loaded: run the script directly, writing to the same log.
  const script = scriptFor(cfg);
  if (!fileExists(script)) throw new Error("The sync script was not found.");
  const logPath = await resolveLogPath(cfg);
  mkdirSync(dirname(logPath), { recursive: true });
  const fd = openSync(logPath, "a");
  const child = spawn("/bin/bash", [script], { cwd: cfg.vault, detached: true, stdio: ["ignore", fd, fd] });
  child.unref();
  closeSync(fd);
  return "Sync started.";
}

/** Turn a launchd job or a cron line on or off, and keep that choice across logins. */
export async function setJobEnabled(label: string, enabled: boolean): Promise<string> {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(label)) throw new Error("Invalid job label.");
  if (scheduler() === "cron") {
    const text = await readCrontab();
    if (isCronLineId(label)) {
      await writeCrontab(withForeignLine(text, label, enabled));
    } else {
      const block = parseBlock(text, label);
      if (block) await writeCrontab(withBlock(text, label, cronLines(block.times, block.command), enabled));
      else if (enabled) throw new Error(`No crontab block for ${label}.`);
    }
    return enabled ? `Turned on ${label}.` : `Turned off ${label}.`;
  }
  const target = `gui/${uid()}/${label}`;
  if (!enabled) {
    await run("/bin/launchctl", ["bootout", target]);
    await run("/bin/launchctl", ["disable", target]);
    return `Turned off ${label}.`;
  }
  await run("/bin/launchctl", ["enable", target]);
  const path = plistPathFor(label);
  if (!fileExists(path)) throw new Error(`No launchd file for ${label}.`);
  const boot = await run("/bin/launchctl", ["bootstrap", `gui/${uid()}`, path]);
  if (boot.code !== 0 && !/already|service already loaded/i.test(boot.stderr)) throw new Error((boot.stderr || boot.stdout).trim());
  return `Turned on ${label}.`;
}

export async function jobLoaded(label: string): Promise<boolean> {
  if (scheduler() === "cron") {
    const text = await readCrontab();
    return isCronLineId(label) ? !!foreignLines(text).find((l) => l.id === label)?.enabled : !!parseBlock(text, label)?.enabled;
  }
  const s = await launchctlState(label);
  return s.loaded && !s.disabled;
}
