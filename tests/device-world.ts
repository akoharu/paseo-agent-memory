import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hooksDir, installGuard, installMergeDriver } from "../server/devices";
import { pluginEnvPath, pluginScriptPath, writePluginScript } from "../server/plugin-sync";
import { SINGLE_DEVICE, type SyncDevices } from "../shared/devices";
import { tempDir, write } from "./helpers";

export const REPO = "acme-dev/vault";
const ID = ["-c", "user.name=t", "-c", "user.email=t@example.com"];

/** Joins superseded_by lists, like the vault's own driver, enough to prove git calls it. */
const DRIVER = `import re, sys
_, a, b = sys.argv[1:4]
x, y = open(a).read(), open(b).read()
t = re.findall(r"superseded_by: \\[(.*)\\]", x + y)
open(a, "w").write(re.sub(r"superseded_by: \\[.*\\]", "superseded_by: [" + ", ".join(t) + "]", x))
`;

/** GitHub as a local bare repo, and devices that each have a vault clone, a data folder, and the real script. */
export function world() {
  const root = tempDir("am-dev-");
  const hub = join(root, "hub", REPO + ".git");
  mkdirSync(hub, { recursive: true });
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", hub]);
  const gh = join(root, "gh");
  writeFileSync(gh, "#!/bin/sh\necho fake\n", { mode: 0o755 });

  const seed = join(root, "seed");
  execFileSync("git", ["init", "-q", "-b", "main", seed]);
  write(seed, "vault-manifest.json", "{}\n");
  write(seed, ".gitattributes", "memories/**/*.md merge=om-memory\n");
  write(seed, ".scripts/merge-memory.py", DRIVER);
  write(seed, "memories/old.md", "# Old\nsuperseded_by: []\n");
  execFileSync("git", ["-C", seed, "add", "-A"]);
  execFileSync("git", ["-C", seed, ...ID, "commit", "-qm", "init"]);
  execFileSync("git", ["-C", seed, "push", "-q", hub, "main"]);

  async function device(name: string, devices: SyncDevices) {
    const home = join(root, name);
    const vault = join(home, "my vault");
    mkdirSync(home);
    execFileSync("git", ["clone", "-q", hub, vault]);
    const git = (...args: string[]) => execFileSync("git", ["-C", vault, ...ID, ...args], { stdio: "pipe" }).toString().trim();
    git("remote", "set-url", "origin", `https://github.com/${REPO}.git`);
    git("config", `url.${join(root, "hub")}/.insteadOf`, "https://github.com/");
    const paseoHome = join(home, "paseo");
    const inHome = async <T>(fn: () => Promise<T>): Promise<T> => {
      const before = process.env.PASEO_HOME;
      process.env.PASEO_HOME = paseoHome;
      try {
        return await fn();
      } finally {
        if (before === undefined) delete process.env.PASEO_HOME;
        else process.env.PASEO_HOME = before;
      }
    };
    const paths = await inHome(async () => {
      await writePluginScript({
        vault, node: "/nonexistent", gh, account: "acme-dev", repo: REPO, branch: "main",
        importClaude: true, refreshIndex: true, push: true, searchModels: [], devices, embedPreload: "",
      });
      if (devices.role !== "single") {
        await installGuard(vault);
        await installMergeDriver(vault);
      }
      return { script: pluginScriptPath(), env: pluginEnvPath(), hooks: hooksDir() };
    });
    const sync = () => {
      const r = spawnSync("bash", [paths.script], { encoding: "utf8" });
      return { status: r.status, out: r.stdout + r.stderr };
    };
    const push = (ref: string) => spawnSync("git", ["-C", vault, "push", "origin", ref], { encoding: "utf8" });
    return { vault, git, sync, push, inHome, ...paths };
  }
  const head = (branch: string) => spawnSync("git", ["-C", hub, "rev-parse", branch], { encoding: "utf8" }).stdout.trim();
  return { device, head };
}

export const MAIN: SyncDevices = { ...SINGLE_DEVICE, role: "main", deviceBranches: ["build-server"] };
export const SECOND: SyncDevices = { ...SINGLE_DEVICE, role: "device", ownBranch: "build-server" };
