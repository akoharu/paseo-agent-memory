import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { SYNC_SCRIPT } from "../server/sync-script";
import { tempDir, write } from "./helpers";

/** A git vault and the plugin's script next to an env file, with push turned off. */
function setup() {
  const dir = tempDir("am-sync-");
  const vault = join(dir, "vault");
  mkdirSync(vault);
  const git = (...args: string[]) => execFileSync("git", ["-C", vault, ...args], { stdio: "pipe" }).toString().trim();
  git("init", "-q", "-b", "main");
  write(vault, "vault-manifest.json", "{}");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "init");
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "vault-sync.sh"), SYNC_SCRIPT, { mode: 0o755 });
  writeFileSync(
    join(bin, "sync.env"),
    [`VAULT='${vault}'`, "NODE=/nonexistent", "GH=/nonexistent", "GH_ACCOUNT=''", "REPO=''", "BRANCH=main", "DO_IMPORT=1", "DO_INDEX=1", "DO_PUSH=0", `IMPORT_MANIFEST='${dir}/m.json'`, "COMMIT_NAME='Sync Test'", "COMMIT_EMAIL='sync@example.com'"].join("\n"),
  );
  const run = () => spawnSync("bash", [join(bin, "vault-sync.sh")], { encoding: "utf8" });
  return { vault, bin, git, run };
}

test("sync script: valid bash", () => {
  const dir = tempDir();
  writeFileSync(join(dir, "s.sh"), SYNC_SCRIPT);
  assert.equal(spawnSync("bash", ["-n", join(dir, "s.sh")]).status, 0);
});

test("sync script: commits changes once, then has nothing to do", () => {
  const s = setup();
  write(s.vault, "memories/a.md", "# A\n");
  const first = s.run();
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.match(first.stdout, /committed 1 files/);
  assert.match(s.git("log", "-1", "--format=%an %s"), /^Sync Test Memory sync \d{4}-\d{2}-\d{2} \(1 files\)$/);
  const second = s.run();
  assert.equal(second.status, 0);
  assert.doesNotMatch(second.stdout, /committed/);
});

test("sync script: a change that looks like a token is not committed", () => {
  const s = setup();
  // Built at run time so no token-shaped literal sits in the repo for secret scanners.
  const fakeToken = ["ghp", "_", "x".repeat(36)].join("");
  write(s.vault, "leak.md", `token ${fakeToken}\n`);
  const r = s.run();
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAILED: possible secret/);
  assert.equal(s.git("log", "--oneline").split("\n").length, 1);
  assert.match(s.git("status", "--porcelain"), /leak\.md/);
});

test("sync script: stops on the wrong branch and while another run holds the lock", () => {
  const s = setup();
  s.git("checkout", "-q", "-b", "other");
  const wrong = s.run();
  assert.equal(wrong.status, 1);
  assert.match(wrong.stdout, /expected main/);
  s.git("checkout", "-q", "main");
  mkdirSync(join(s.bin, "sync.lock"));
  const locked = s.run();
  assert.equal(locked.status, 0);
  assert.match(locked.stdout, /skipped: another sync is running/);
});

test("sync script: push on without a repo fails with a clear message", () => {
  const s = setup();
  execFileSync("sed", ["-i.bak", "s/DO_PUSH=0/DO_PUSH=1/", join(s.bin, "sync.env")]);
  const r = s.run();
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAILED: no GitHub repo chosen/);
});
