import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";
import type { SyncDevices } from "../shared/devices";
import { hasQmd } from "./search-models";
import { SYNC_SCRIPT } from "./sync-script";
import { fileExists, run } from "./util";

/** The plugin's own job (launchd label, or the name of its crontab block). Generic on purpose: no user name in the label. */
export const PLUGIN_LABEL = "sh.paseo.agent-memory.sync";

export function dataDir(): string {
  return join(process.env.PASEO_HOME ?? join(homedir(), ".paseo"), "plugin-data", "agent-memory");
}
export const pluginScriptPath = () => join(dataDir(), "vault-sync.sh");
export const pluginEnvPath = () => join(dataDir(), "sync.env");
/** macOS keeps logs in ~/Library/Logs; elsewhere they sit next to the script. */
const logDir = () => (platform() === "darwin" ? join(homedir(), "Library", "Logs") : dataDir());
export const pluginLogPath = () => join(logDir(), "agent-memory-sync.log");
export const pluginImportManifest = () => join(logDir(), "agent-memory-import.json");

// ---------- gh CLI ----------

export async function findGh(): Promise<string> {
  for (const p of ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh"]) if (existsSync(p)) return p;
  const r = await run("/bin/sh", ["-lc", "command -v gh"]);
  return r.code === 0 ? r.stdout.trim() : "";
}

export interface GhAccount {
  login: string;
  active: boolean;
}

/** Accounts logged in to github.com through `gh auth login`. */
export async function ghAccounts(gh: string): Promise<GhAccount[]> {
  if (!gh) return [];
  const r = await run(gh, ["auth", "status", "--hostname", "github.com"]);
  const text = r.stdout + "\n" + r.stderr;
  const out: GhAccount[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = /Logged in to github\.com account (\S+)/.exec(lines[i]!);
    if (!m) continue;
    const next = lines.slice(i + 1, i + 4).join(" ");
    out.push({ login: m[1]!, active: /Active account: true/.test(next) });
  }
  return out;
}

async function tokenFor(gh: string, account: string): Promise<string> {
  const r = await run(gh, ["auth", "token", "--user", account]);
  const token = r.stdout.trim();
  if (r.code !== 0 || !token) throw new Error(`No gh token for ${account}. Run "gh auth login" in a terminal.`);
  return token;
}

/** Run gh as one account, without changing the active account. */
async function ghAs(gh: string, account: string, args: string[]) {
  const token = await tokenFor(gh, account);
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    import("node:child_process").then(({ execFile }) => {
      execFile(gh, args, { env: { ...process.env, GH_TOKEN: token }, timeout: 30_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) =>
        resolve({ code: err ? 1 : 0, stdout: String(stdout), stderr: String(stderr) }),
      );
    });
  });
}

export interface RepoInfo {
  nameWithOwner: string;
  private: boolean;
  updatedAt: string;
  description: string;
}

/** Repos the account can push to: its own, collaborations, and organization repos. */
export async function listRepos(gh: string, account: string): Promise<RepoInfo[]> {
  const r = await ghAs(gh, account, [
    "api",
    "user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member",
    "--paginate",
    "--jq",
    ".[] | select(.permissions.push == true) | [.full_name, .private, .updated_at, (.description // \"\")] | @tsv",
  ]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Could not list repositories.");
  return r.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [nameWithOwner = "", priv = "", updatedAt = "", description = ""] = line.split("\t");
      return { nameWithOwner, private: priv === "true", updatedAt, description };
    });
}

export async function createRepo(gh: string, account: string, name: string): Promise<string> {
  const full = name.includes("/") ? name : `${account}/${name}`;
  const r = await ghAs(gh, account, ["repo", "create", full, "--private", "--description", "Agent memory vault backup"]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Could not create the repository.");
  return full;
}

/** Check that the account can reach the repo, and report the remote branch head and the branch names. */
export async function testRepo(gh: string, account: string, repo: string, branch: string): Promise<{ message: string; branches: string[] }> {
  const token = await tokenFor(gh, account);
  const helper = "!f() { echo username=x-access-token; echo password=$SYNC_TOKEN; }; f";
  const { execFile } = await import("node:child_process");
  return new Promise((resolve, reject) => {
    execFile(
      "/usr/bin/git",
      ["-c", "credential.helper=", "-c", `credential.helper=${helper}`, "ls-remote", `https://github.com/${repo}.git`],
      { env: { ...process.env, SYNC_TOKEN: token, GIT_TERMINAL_PROMPT: "0" }, timeout: 30_000 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(String(stderr).trim().split("\n").pop() || "Could not reach the repository."));
        const heads = String(stdout).split("\n").filter((l) => l.includes("refs/heads/"));
        const mine = heads.find((l) => l.endsWith(`refs/heads/${branch}`));
        const branches = heads.map((l) => l.split("refs/heads/")[1]!.trim());
        const message =
          heads.length === 0
            ? `Connected. ${repo} is empty; the first sync creates branch ${branch}.`
            : mine
              ? `Connected. Branch ${branch} is at ${mine.slice(0, 7)}.`
              : `Connected. Branch ${branch} does not exist yet; the first sync creates it.`;
        resolve({ message, branches });
      },
    );
  });
}

// ---------- install ----------

const q = (v: string) => `'${v.replace(/'/g, `'\\''`)}'`;

export interface PluginSyncConfig {
  vault: string;
  node: string;
  gh: string;
  account: string;
  repo: string;
  branch: string;
  importClaude: boolean;
  refreshIndex: boolean;
  push: boolean;
  /** Model files "qmd embed" needs. The sync skips the index refresh while one is missing. */
  searchModels: string[];
  devices: SyncDevices;
  /** Optional module for "node --import" on the embed run. */
  embedPreload: string;
}

/** Write the script and its env file. the schedule is set by saveSchedule with the plugin label. */
export async function writePluginScript(cfg: PluginSyncConfig): Promise<void> {
  const dir = dataDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name = (await run("/usr/bin/git", ["-C", cfg.vault, "config", "user.name"])).stdout.trim() || "Agent memory sync";
  const email = (await run("/usr/bin/git", ["-C", cfg.vault, "config", "user.email"])).stdout.trim() || "agent-memory@localhost";
  const env = [
    "# Written by the Agent memory Paseo plugin. Change these in the plugin settings.",
    `VAULT=${q(cfg.vault)}`,
    `NODE=${q(cfg.node)}`,
    `GH=${q(cfg.gh)}`,
    `GH_ACCOUNT=${q(cfg.account)}`,
    `REPO=${q(cfg.repo)}`,
    `BRANCH=${q(cfg.branch)}`,
    `ROLE=${q(cfg.devices.role)}`,
    `PUSH_BRANCH=${q(cfg.devices.role === "device" ? cfg.devices.ownBranch : cfg.branch)}`,
    `DEVICE_BRANCHES=${q(cfg.devices.role === "main" ? cfg.devices.deviceBranches.join(" ") : "")}`,
    ...(cfg.devices.role === "device" && cfg.devices.sharedClaudeDirs ? [`export OM_CLAUDE_SHARED_DIRS=${q(cfg.devices.sharedClaudeDirs)}`] : []),
    `DO_IMPORT=${cfg.importClaude ? 1 : 0}`,
    `DO_INDEX=${cfg.refreshIndex ? 1 : 0}`,
    `DO_PUSH=${cfg.push ? 1 : 0}`,
    `SEARCH_MODELS=${q(cfg.searchModels.join(":"))}`,
    `QMD_PRELOAD=${q(cfg.embedPreload)}`,
    `IMPORT_MANIFEST=${q(pluginImportManifest())}`,
    `COMMIT_NAME=${q(name)}`,
    `COMMIT_EMAIL=${q(email)}`,
    `export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"`,
    "",
  ].join("\n");
  writeFileSync(pluginEnvPath(), env, { mode: 0o600 });
  writeFileSync(pluginScriptPath(), SYNC_SCRIPT, { mode: 0o755 });
  chmodSync(pluginScriptPath(), 0o755);
}

export function vaultCapabilities(vault: string) {
  return {
    canImport: fileExists(join(vault, ".scripts", "migrate-legacy-memory.ts")),
    canIndex: hasQmd(vault),
  };
}
