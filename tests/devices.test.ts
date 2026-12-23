import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { checkDevices, installGuard, removeGuard } from "../server/devices";
import { writePluginScript } from "../server/plugin-sync";
import { scriptSyncsVault } from "../server/sync";
import { branchProblem, sharedDirsProblem, SINGLE_DEVICE } from "../shared/devices";
import { MAIN, REPO, SECOND, world } from "./device-world";
import { tempDir, write } from "./helpers";

test("push guard: hooks the vault already had still run, and come back when the guard is removed", async () => {
  const w = world();
  const d = await w.device("second", SINGLE_DEVICE);
  const mine = join(d.vault, "..", "my-hooks");
  mkdirSync(mine);
  writeFileSync(join(mine, "pre-commit"), "#!/bin/sh\necho ran > \"$(git rev-parse --git-dir)/pre-commit-ran\"\n", { mode: 0o755 });
  writeFileSync(join(mine, "pre-push"), "#!/bin/sh\ngrep -q refs/heads/blocked && exit 1\nexit 0\n", { mode: 0o755 });
  d.git("config", "core.hooksPath", mine);
  await d.inHome(async () => {
    await writePluginScript({
      vault: d.vault, node: "", gh: "", account: "", repo: REPO, branch: "main", importClaude: false, refreshIndex: false, push: true,
      searchModels: [], devices: MAIN, embedPreload: "",
    });
    await installGuard(d.vault);
    await installGuard(d.vault); // a second save must not lose the first folder
  });
  assert.equal(d.git("config", "core.hooksPath"), d.hooks);
  write(d.vault, "x.md", "x\n");
  d.git("add", "-A");
  d.git("commit", "-qm", "x");
  assert.ok(existsSync(join(d.vault, ".git", "pre-commit-ran")));
  assert.equal(d.push("HEAD:refs/heads/blocked").status, 1, "the user's own pre-push still decides");
  assert.equal(d.push("HEAD:refs/heads/main").status, 0);
  await d.inHome(() => removeGuard(d.vault));
  assert.equal(d.git("config", "core.hooksPath"), mine);
});

test("devices: shared Claude folders reach the importer only on a second device", async () => {
  const w = world();
  const second = await w.device("second", { ...SECOND, sharedClaudeDirs: "-home-me-app=app" });
  assert.match(readFileSync(second.env, "utf8"), /^export OM_CLAUDE_SHARED_DIRS='-home-me-app=app'$/m);
  const main = await w.device("main", { ...MAIN, sharedClaudeDirs: "-home-me-app=app" });
  assert.doesNotMatch(readFileSync(main.env, "utf8"), /OM_CLAUDE_SHARED_DIRS/);
});

test("devices: choices that cannot work are refused before anything is written", () => {
  assert.throws(() => checkDevices(SECOND, "main", false), /Turn on Push/);
  assert.throws(() => checkDevices({ ...SECOND, ownBranch: "main" }, "main", true), /is the main branch/);
  assert.throws(() => checkDevices({ ...MAIN, deviceBranches: [] }, "main", true), /at least one other device/);
  assert.throws(() => checkDevices({ ...SECOND, sharedClaudeDirs: "folder" }, "main", true), /folder=project/);
  assert.doesNotThrow(() => checkDevices(SINGLE_DEVICE, "", false));
  for (const bad of ["", "a b", "-x", "a..b", "x.lock", "a/", "$(id)", "a;b"]) assert.ok(branchProblem(bad, "main"), bad);
  for (const good of ["build-server", "devices/laptop.2"]) assert.equal(branchProblem(good, "main"), null);
  assert.equal(sharedDirsProblem("-home-me-app=app, -home-me-b=b"), null);
});

test("older jobs: a script outside the vault counts only when it runs git on the vault", () => {
  const dir = tempDir();
  const script = (name: string, text: string) => {
    writeFileSync(join(dir, name), text);
    return join(dir, name);
  };
  assert.ok(scriptSyncsVault(script("merge.sh", "cd /v/vault\ngit merge -q origin/x\n"), "/v/vault"));
  assert.ok(!scriptSyncsVault(script("read.sh", "grep -r todo /v/vault\n"), "/v/vault"));
  assert.ok(!scriptSyncsVault(script("else.sh", "cd /v/other\ngit push\n"), "/v/vault"));
});
