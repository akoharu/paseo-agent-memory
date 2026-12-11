import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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

/**
 * Search index step. A fake "node" stands in for both the memory importer (it reports one
 * imported note, so the index step runs) and qmd (it records its arguments).
 */
function indexSetup(models: string) {
  const s = setup();
  const dir = join(s.bin, "..");
  write(s.vault, "vault-manifest.json", JSON.stringify({ qmd_index: "t" }));
  write(s.vault, ".scripts/migrate-legacy-memory.ts", "// importer\n");
  write(s.vault, ".claude/scripts/node_modules/@tobilu/qmd/dist/cli/qmd.js", "// qmd\n");
  const calls = join(dir, "qmd-calls.txt");
  const fakeNode = join(dir, "fake-node");
  writeFileSync(
    fakeNode,
    [
      "#!/bin/bash",
      'case "$*" in',
      `  *migrate-legacy-memory*) m=""; while [ $# -gt 0 ]; do [ "$1" = --manifest ] && m="$2"; shift; done; echo '{"counts":{"claude":{"imported":1,"updated":0}},"entries":[]}' > "$m" ;;`,
      `  *qmd.js*) echo "$*" >> '${calls}' ;;`,
      "esac",
    ].join("\n"),
    { mode: 0o755 },
  );
  const env = readFileSync(join(s.bin, "sync.env"), "utf8").replace("NODE=/nonexistent", `NODE='${fakeNode}'`);
  writeFileSync(join(s.bin, "sync.env"), env + `\nSEARCH_MODELS='${models}'\n`);
  const qmdCalls = () => (existsSync(calls) ? readFileSync(calls, "utf8") : "");
  return { ...s, dir, qmdCalls };
}

test("sync script: no index refresh while a search model is missing (qmd embed would download it)", () => {
  const s = indexSetup("/nonexistent/hf_Qwen_Qwen3-Embedding-0.6B-Q8_0.gguf");
  const r = s.run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /search index refresh skipped: search models are not downloaded \(hf_Qwen_Qwen3-Embedding-0\.6B-Q8_0\.gguf\)/);
  assert.equal(s.qmdCalls(), "", "qmd was not started");
});

test("sync script: no index refresh while search is off (QMD parked)", () => {
  const s = indexSetup("");
  const scope = join(s.vault, ".claude/scripts/node_modules/@tobilu");
  renameSync(join(scope, "qmd"), join(scope, "qmd.off"));
  const r = s.run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /search index refresh skipped: search is off/);
  assert.equal(s.qmdCalls(), "");
});

test("sync script: refreshes the index when the models are on disk", () => {
  const s0 = tempDir();
  const model = join(s0, "hf_model.gguf");
  writeFileSync(model, "GGUF");
  const s = indexSetup(model);
  const r = s.run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /search index refreshed/);
  assert.match(s.qmdCalls(), /--index t update\n.*--index t embed/);
});
