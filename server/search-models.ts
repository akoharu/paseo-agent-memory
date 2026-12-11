/**
 * Search models for the vault's QMD (om search).
 *
 * qmd downloads its GGUF models on first use, inside whatever process needs them. With om that
 * means every om session on a new device starts its own 1.3 GB download and waits for it, so
 * search and recall hang for minutes. The plugin avoids that:
 *
 * 1. Park QMD: rename the package folder to `qmd.off` (or remove the `qmd` symlink to it), so om
 *    cannot see QMD and answers by keyword only.
 * 2. Download the two models (embedding and reranker) once, in one background process, with
 *    progress and a sha256 check against Hugging Face's `X-Linked-ETag`.
 * 3. Turn QMD on again with a symlink `qmd -> qmd.off`. A symlink, not a rename: a running qmd
 *    process loads code by its real path, so removing the link later does not break it.
 *
 * "Search off" is the same park, by the user's choice (for a CPU-only device where a recall is slow).
 */
import { spawn } from "node:child_process";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { downloadBytes, SLOW_RECALL_MS, type SearchModel, type SearchState, type SearchStatus } from "../shared/contracts";
import { MODEL_WORKER_SCRIPT } from "./model-worker";

type Env = Record<string, string | undefined>;

/** qmd 2.8.3 defaults. The vault template may prefer another embedder (lib/qmd-models.ts). */
export const QMD_DEFAULT_EMBED = "hf:ggml-org/embeddinggemma-300M-GGUF/embeddinggemma-300M-Q8_0.gguf";
export const QMD_DEFAULT_RERANK = "hf:ggml-org/Qwen3-Reranker-0.6B-Q8_0-GGUF/qwen3-reranker-0.6b-q8_0.gguf";

// ---------- QMD package: on, parked ----------

export function qmdPaths(vault: string) {
  const scope = join(vault, ".claude", "scripts", "node_modules", "@tobilu");
  return { scope, pkg: join(scope, "qmd"), off: join(scope, "qmd.off") };
}

const CLI = ["dist", "cli", "qmd.js"];

/** om can see QMD (a real folder or the symlink to qmd.off). */
export function qmdOn(vault: string): boolean {
  return existsSync(join(qmdPaths(vault).pkg, ...CLI));
}

/** The vault has a QMD package, on or parked. */
export function hasQmd(vault: string): boolean {
  return qmdOn(vault) || existsSync(join(qmdPaths(vault).off, ...CLI));
}

function lexists(p: string): boolean {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/** Hide QMD from om. Safe to call when it is already parked. */
export function parkQmd(vault: string): void {
  const { pkg, off } = qmdPaths(vault);
  if (!lexists(pkg)) return;
  if (lstatSync(pkg).isSymbolicLink()) {
    unlinkSync(pkg);
    return;
  }
  if (lexists(off)) throw new Error("Both qmd and qmd.off exist in the vault's node_modules/@tobilu. Remove one by hand.");
  renameSync(pkg, off);
}

/** Show QMD to om again through a symlink to qmd.off. Safe to call when it is already on. */
export function unparkQmd(vault: string): void {
  const { pkg, off } = qmdPaths(vault);
  if (lexists(pkg)) return;
  if (!existsSync(join(off, ...CLI))) throw new Error("No parked QMD (qmd.off) was found.");
  symlinkSync("qmd.off", pkg, "dir");
}

// ---------- models ----------

export function qmdConfigDir(env: Env = process.env, home = homedir()): string {
  if (env.QMD_CONFIG_DIR) return env.QMD_CONFIG_DIR;
  return join(env.XDG_CONFIG_HOME || join(home, ".config"), "qmd");
}

export function modelCacheDir(env: Env = process.env, home = homedir()): string {
  return join(env.XDG_CACHE_HOME || join(home, ".cache"), "qmd", "models");
}

/** The qmd index name the vault owns (vault-manifest.json qmd_index), or "index" (qmd's default). */
export function qmdIndexName(vault: string): string {
  try {
    const m = JSON.parse(readFileSync(join(vault, "vault-manifest.json"), "utf8")) as { qmd_index?: unknown };
    return typeof m.qmd_index === "string" && m.qmd_index ? m.qmd_index : "index";
  } catch {
    return "index";
  }
}

/** Read `models.embed` and `models.rerank` from qmd's YAML config. Only the simple block form. */
export function readModelConfig(text: string): { embed?: string; rerank?: string } {
  const block = /^models:[ \t]*(?:#[^\n]*)?\n((?:[ \t]+.*\n?|[ \t]*\n)*)/m.exec(text);
  if (!block) return {};
  const out: { embed?: string; rerank?: string } = {};
  for (const line of block[1]!.split("\n")) {
    const m = /^[ \t]+(embed|rerank):[ \t]*(.*?)[ \t]*$/.exec(line);
    if (!m) continue;
    let v = m[2]!;
    const hash = v.search(/\s#/);
    if (hash >= 0) v = v.slice(0, hash).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (v) out[m[1] as "embed" | "rerank"] = v;
  }
  return out;
}

/** The embedder the vault template writes into qmd's config on its first run, if it names one. */
function templateEmbed(vault: string): string | undefined {
  try {
    const src = readFileSync(join(vault, ".claude", "scripts", "lib", "qmd-models.ts"), "utf8");
    return /PREFERRED_EMBED_MODEL\s*=\s*\n?\s*"(hf:[^"]+)"/.exec(src)?.[1];
  } catch {
    return undefined;
  }
}

/**
 * The file name node-llama-cpp gives an `hf:<user>/<model>/<path>` URI in the model folder
 * (node-llama-cpp 3.x buildHuggingFaceFilePrefix, main branch, no split parts):
 * `hf_<user>_[<model>_][<folders>_]<file>`. The model part is left out when the file name
 * starts with the model name without "-GGUF".
 */
export function hfFileName(uri: string): string {
  const m = /^hf:([^/]+)\/([^/#]+)\/([^#]+)$/.exec(uri);
  if (!m) throw new Error(`Not a Hugging Face model URI: ${uri}`);
  const [, user, model, path] = m as unknown as [string, string, string, string];
  const parts = path.split("/");
  const file = parts.pop()!;
  const lower = file.toLowerCase();
  const stem = lower.endsWith(".gguf") ? file.slice(0, -5) : file;
  const prefix = ["hf", user];
  const sameAsModel = model.toLowerCase().endsWith("-gguf") && lower.endsWith(".gguf") && stem.toLowerCase().startsWith(model.slice(0, -5).toLowerCase());
  if (!sameAsModel) prefix.push(model);
  if (parts.length && lower.endsWith(".gguf") && parts[parts.length - 1]!.toLowerCase() === stem.toLowerCase()) parts.pop();
  if (parts.length) prefix.push(parts.join("__"));
  return prefix.join("_") + "_" + file;
}

export function hfParts(uri: string): { repo: string; path: string } {
  const m = /^hf:([^/]+\/[^/#]+)\/([^#]+)$/.exec(uri);
  if (!m) throw new Error(`Not a Hugging Face model URI: ${uri}`);
  return { repo: m[1]!, path: m[2]! };
}

/** A complete GGUF file starts with the bytes "GGUF". */
export function isGguf(path: string): boolean {
  try {
    const fd = openSync(path, "r");
    try {
      const b = Buffer.alloc(4);
      return readSync(fd, b, 0, 4, 0) === 4 && b.toString("latin1") === "GGUF";
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
}

/** The two models om search needs (the query-expansion model is not used by om). */
export function searchModels(vault: string, env: Env = process.env, home = homedir()): Array<SearchModel & { path: string }> {
  let cfg: { embed?: string; rerank?: string } = {};
  try {
    cfg = readModelConfig(readFileSync(join(qmdConfigDir(env, home), `${qmdIndexName(vault)}.yml`), "utf8"));
  } catch {
    /* no config yet: qmd writes it on first use */
  }
  const dir = modelCacheDir(env, home);
  const sizes = readJob(env, home)?.sizes ?? {};
  const learned = readSizeCache(env, home).sizes;
  const make = (role: "embed" | "rerank", uri: string) => {
    const file = uri.startsWith("hf:") ? hfFileName(uri) : uri.split("/").pop()!;
    const path = uri.startsWith("hf:") ? join(dir, file) : uri;
    const present = isGguf(path);
    // A file on disk has its real size; a missing one has the size the worker or a HEAD learned.
    const sizeBytes = present ? fileSize(path) : sizes[file] || learned[uri] || 0;
    return { role, uri, file, path, present, sizeBytes };
  };
  return [
    make("embed", cfg.embed || env.QMD_EMBED_MODEL || templateEmbed(vault) || QMD_DEFAULT_EMBED),
    make("rerank", cfg.rerank || env.QMD_RERANK_MODEL || QMD_DEFAULT_RERANK),
  ];
}

function fileSize(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

// ---------- model sizes before the first download ----------

/**
 * Sizes of models that are not on disk yet, learned with one HEAD per model and kept in the
 * plugin data folder, so the Search section can say "Downloads 1.28 GB once" before the worker
 * runs. Keyed by model URI. A failed HEAD (offline, Hugging Face down) is kept too, so the status
 * call does not wait on the network again before SIZE_RETRY_MS.
 */
interface SizeCache {
  sizes: Record<string, number>;
  failed: Record<string, string>;
}

export const SIZE_RETRY_MS = 10 * 60_000;
const SIZE_TIMEOUT_MS = 4_000;
const sizesPath = (env: Env, home: string) => join(pluginDataDir(env, home), "search-sizes.json");

function readSizeCache(env: Env, home: string): SizeCache {
  try {
    const c = JSON.parse(readFileSync(sizesPath(env, home), "utf8")) as Partial<SizeCache>;
    return { sizes: c.sizes ?? {}, failed: c.failed ?? {} };
  } catch {
    return { sizes: {}, failed: {} };
  }
}

/** The file size Hugging Face reports for an `hf:` model URI, from a HEAD without following the redirect. */
export async function headModelSize(uri: string, endpoint: string, timeoutMs = SIZE_TIMEOUT_MS): Promise<number> {
  const { repo, path } = hfParts(uri);
  const url = `${endpoint.replace(/\/+$/, "")}/${repo}/resolve/main/${path.split("/").map(encodeURIComponent).join("/")}`;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(url, { method: "HEAD", redirect: "manual", signal: abort.signal });
  } finally {
    clearTimeout(timer);
  }
  if (res.status >= 400) throw new Error(`Hugging Face answered ${res.status} for ${repo}/${path}`);
  // On the redirect, Content-Length is the redirect body, not the file: only X-Linked-Size counts there.
  const size = Number(res.headers.get("x-linked-size") || (res.status === 200 ? res.headers.get("content-length") : 0) || 0);
  if (!(size > 0)) throw new Error(`Hugging Face sent no size for ${repo}/${path}`);
  return size;
}

const learning = new Map<string, Promise<void>>();

/**
 * HEAD each missing `hf:` model whose size is not known yet, and save the sizes. Calls for the
 * same data folder share one run. Never throws: a size that cannot be learned stays 0.
 */
export function learnModelSizes(vault: string, env: Env = process.env, home = homedir(), opts: { endpoint?: string; now?: number } = {}): Promise<void> {
  const key = sizesPath(env, home);
  const running = learning.get(key);
  if (running) return running;
  const run = (async () => {
    const now = opts.now ?? Date.now();
    const cache = readSizeCache(env, home);
    const todo = searchModels(vault, env, home).filter((m) => {
      if (m.present || m.sizeBytes > 0 || !m.uri.startsWith("hf:")) return false;
      const failedAt = Date.parse(cache.failed[m.uri] ?? "");
      return !(now - failedAt < SIZE_RETRY_MS);
    });
    if (!todo.length) return;
    const endpoint = opts.endpoint ?? env.HF_ENDPOINT ?? "https://huggingface.co";
    const results = await Promise.all(todo.map((m) => headModelSize(m.uri, endpoint).then((size) => ({ m, size }), () => ({ m, size: 0 }))));
    for (const { m, size } of results) {
      if (size > 0) {
        cache.sizes[m.uri] = size;
        delete cache.failed[m.uri];
      } else cache.failed[m.uri] = new Date(now).toISOString();
    }
    try {
      mkdirSync(pluginDataDir(env, home), { recursive: true, mode: 0o700 });
      writeFileSync(key, JSON.stringify(cache, null, 2));
    } catch {
      /* sizes are only a hint */
    }
  })().finally(() => learning.delete(key));
  learning.set(key, run);
  return run;
}

/** searchStatus, but first learn the sizes of missing models so the hint can name the download size. */
export async function searchStatusWithSizes(vault: string, env: Env = process.env, home = homedir(), gpu = detectGpu(), opts: { endpoint?: string; now?: number } = {}): Promise<SearchStatus> {
  const first = searchStatus(vault, env, home, gpu);
  if (first.state === "no-qmd" || first.state === "downloading" || first.models.every((m) => m.present || m.sizeBytes > 0)) return first;
  await learnModelSizes(vault, env, home, opts);
  return searchStatus(vault, env, home, gpu);
}

// ---------- device ----------

export function detectGpu(platform = process.platform, arch = process.arch, exists: (p: string) => boolean = existsSync): { found: boolean; reason: string } {
  if (platform === "darwin" && arch === "arm64") return { found: true, reason: "GPU found (Apple Silicon)." };
  if (platform === "linux" && exists("/dev/nvidia0")) return { found: true, reason: "GPU found (NVIDIA)." };
  if (platform === "linux" && exists("/dev/kfd")) return { found: true, reason: "GPU found (AMD)." };
  return { found: false, reason: "No GPU found. The reranker is slow on a CPU." };
}

// ---------- download job ----------

/** Written by the worker; read by the plugin. Lives in the plugin data folder. */
export interface JobFile {
  pid: number;
  state: "downloading" | "failed" | "done";
  index: number;
  phase: "download" | "verify";
  doneBytes: number;
  totalBytes: number;
  startedAt: string;
  updatedAt: string;
  error: string | null;
  /** Expected size by model file name, filled as the worker learns it. */
  sizes: Record<string, number>;
}

export function pluginDataDir(env: Env = process.env, home = homedir()): string {
  return join(env.PASEO_HOME ?? join(home, ".paseo"), "plugin-data", "agent-memory");
}
const jobPath = (env: Env, home: string) => join(pluginDataDir(env, home), "search-models.json");
const recallPath = (env: Env, home: string) => join(pluginDataDir(env, home), "search-recall.json");

export function readJob(env: Env = process.env, home = homedir()): JobFile | null {
  try {
    return JSON.parse(readFileSync(jobPath(env, home), "utf8")) as JobFile;
  } catch {
    return null;
  }
}

export function alive(pid: number): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** A job that says "downloading" but whose process is gone crashed: report it as failed. */
function jobState(job: JobFile | null): JobFile | null {
  if (job?.state === "downloading" && !alive(job.pid)) return { ...job, state: "failed", error: job.error ?? "The download stopped (the process ended)." };
  return job;
}

export function readLastRecall(env: Env = process.env, home = homedir()): { ms: number; at: string } | null {
  try {
    const r = JSON.parse(readFileSync(recallPath(env, home), "utf8")) as { ms?: unknown; at?: unknown };
    return typeof r.ms === "number" && typeof r.at === "string" ? { ms: r.ms, at: r.at } : null;
  } catch {
    return null;
  }
}

export function writeLastRecall(ms: number, env: Env = process.env, home = homedir()): void {
  mkdirSync(pluginDataDir(env, home), { recursive: true });
  writeFileSync(recallPath(env, home), JSON.stringify({ ms, at: new Date().toISOString() }));
}

export function searchStatus(vault: string, env: Env = process.env, home = homedir(), gpu = detectGpu()): SearchStatus {
  const job = jobState(readJob(env, home));
  const models = searchModels(vault, env, home);
  const on = qmdOn(vault);
  const allPresent = models.every((m) => m.present);
  let state: SearchState;
  if (!hasQmd(vault)) state = "no-qmd";
  else if (job?.state === "downloading") state = "downloading";
  else if (on) state = allPresent ? "ready" : "needs-models";
  else if (job?.state === "failed") state = "failed";
  else state = "off";
  const lastRecall = state === "ready" ? readLastRecall(env, home) : null;
  return {
    state,
    qmdOn: on,
    models: models.map(({ path: _path, ...m }) => m),
    progress:
      state === "downloading" && job
        ? { index: job.index, doneBytes: job.doneBytes, totalBytes: job.totalBytes, phase: job.phase, startedAt: job.startedAt }
        : null,
    error: state === "failed" ? job?.error ?? "The download failed." : null,
    gpu,
    lastRecall,
    slow: !!lastRecall && lastRecall.ms > SLOW_RECALL_MS,
  };
}

/** One line for om health and the overview, or null when search needs nothing. */
export function searchSummary(s: SearchStatus): string | null {
  const total = s.models.reduce((n, m) => n + m.sizeBytes, 0);
  const mb = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${Math.round(b / 1e6)} MB`);
  switch (s.state) {
    case "downloading": {
      const p = s.progress;
      if (!p) return "Search models: downloading. Search is off until they are ready.";
      const current = p.phase === "verify" ? s.models[p.index]?.sizeBytes ?? 0 : p.doneBytes;
      const done = s.models.slice(0, p.index).reduce((n, m) => n + m.sizeBytes, 0) + current;
      const all = total || p.totalBytes;
      const pct = all ? Math.min(100, Math.floor((done / all) * 100)) : 0;
      return `Search models: downloading ${pct}% (${mb(done)} of ${mb(all)}). Search is off until they are ready.`;
    }
    case "needs-models": {
      const size = downloadBytes(s);
      return `Search models: missing${size ? ` (${mb(size)})` : ""}. The first om search in each session downloads them and waits. Download them in Agent memory settings.`;
    }
    case "failed":
      return `Search models: the download failed (${s.error ?? "unknown error"}). Search is off.`;
    default:
      return s.slow && s.lastRecall ? `Search is slow on this device: one recall took ${(s.lastRecall.ms / 1000).toFixed(1)} s.` : null;
  }
}

/**
 * Park QMD and start the one download process. Returns at once; the worker writes progress to
 * the job file and turns QMD on again when both models are on disk.
 */
export function startDownload(vault: string, node: string, opts: { env?: Env; home?: string; endpoint?: string } = {}): { pid: number } {
  const env = opts.env ?? process.env;
  const home = opts.home ?? homedir();
  if (!hasQmd(vault)) throw new Error("This vault has no QMD, so there is nothing to download.");
  const running = jobState(readJob(env, home));
  if (running?.state === "downloading") throw new Error("The models are already downloading.");
  const models = searchModels(vault, env, home);
  for (const m of models) if (!m.uri.startsWith("hf:") && !m.present) throw new Error(`Model file not found: ${m.uri}`);
  parkQmd(vault);
  const dir = pluginDataDir(env, home);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const script = join(dir, "search-models-worker.mjs");
  writeFileSync(script, MODEL_WORKER_SCRIPT, { mode: 0o644 });
  const job = {
    jobPath: jobPath(env, home),
    cacheDir: modelCacheDir(env, home),
    endpoint: (opts.endpoint ?? env.HF_ENDPOINT ?? "https://huggingface.co").replace(/\/+$/, ""),
    models: models.filter((m) => m.uri.startsWith("hf:")).map((m) => ({ ...hfParts(m.uri), target: m.path, file: m.file })),
    qmd: qmdPaths(vault),
  };
  const jobInput = join(dir, "search-models-job.json");
  writeFileSync(jobInput, JSON.stringify(job, null, 2));
  rmSync(job.jobPath, { force: true });
  const log = openSync(join(dir, "search-models.log"), "a");
  const child = spawn(node, [script, jobInput], { detached: true, stdio: ["ignore", log, log], env: { ...process.env, ...env } });
  closeSync(log);
  child.unref();
  const now = new Date().toISOString();
  // The worker overwrites this at once; writing it here means the status is right from the first poll.
  if (!existsSync(job.jobPath)) {
    writeFileSync(job.jobPath, JSON.stringify({ pid: child.pid ?? 0, state: "downloading", index: 0, phase: "download", doneBytes: 0, totalBytes: 0, startedAt: now, updatedAt: now, error: null, sizes: {} } satisfies JobFile));
  }
  return { pid: child.pid ?? 0 };
}

/** Turn search off (park) or on (unpark). On needs both models on disk. */
export function setSearch(vault: string, on: boolean, env: Env = process.env, home = homedir()): string {
  if (!hasQmd(vault)) throw new Error("This vault has no QMD.");
  if (jobState(readJob(env, home))?.state === "downloading") throw new Error("The models are downloading. Search turns on by itself when they are ready.");
  if (!on) {
    parkQmd(vault);
    rmSync(jobPath(env, home), { force: true });
    return "Search is off. om finds notes by keyword only. New om sessions use this at once.";
  }
  if (!searchModels(vault, env, home).every((m) => m.present)) throw new Error("The search models are not on disk. Download them first.");
  unparkQmd(vault);
  rmSync(recallPath(env, home), { force: true });
  return "Search is on. New om sessions use it.";
}
