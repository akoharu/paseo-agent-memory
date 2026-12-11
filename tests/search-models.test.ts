import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import {
  detectGpu,
  hfFileName,
  modelCacheDir,
  parkQmd,
  qmdOn,
  qmdPaths,
  readJob,
  readModelConfig,
  searchStatus,
  searchSummary,
  setSearch,
  startDownload,
  unparkQmd,
  writeLastRecall,
} from "../server/search-models";
import { tempDir, write } from "./helpers";

const EMBED = "hf:Qwen/Qwen3-Embedding-0.6B-GGUF/Qwen3-Embedding-0.6B-Q8_0.gguf";
const RERANK = "hf:ggml-org/Qwen3-Reranker-0.6B-Q8_0-GGUF/qwen3-reranker-0.6b-q8_0.gguf";

/** A vault with a QMD package, a qmd config naming the two models, and its own cache, config and data folders. */
function fixture() {
  const root = tempDir("am-search-");
  const vault = join(root, "vault");
  write(vault, "vault-manifest.json", JSON.stringify({ qmd_index: "test-index" }));
  write(vault, ".claude/scripts/node_modules/@tobilu/qmd/dist/cli/qmd.js", "// qmd\n");
  const env = { XDG_CACHE_HOME: join(root, "cache"), QMD_CONFIG_DIR: join(root, "qmdcfg"), PASEO_HOME: join(root, "paseo") };
  write(env.QMD_CONFIG_DIR, "test-index.yml", `collections:\n  test-index:\n    path: ${vault}\nmodels:\n  embed: ${EMBED}\n  generate: hf:tobil/x-gguf/x.gguf\n  rerank: "${RERANK}" # comment\n`);
  const status = () => searchStatus(vault, env, root, { found: false, reason: "No GPU found." });
  const putModel = (uri: string) => write(modelCacheDir(env, root), hfFileName(uri), "GGUF" + "x".repeat(32));
  return { root, vault, env, status, putModel };
}

test("model file names match what node-llama-cpp looks for", () => {
  // Both names are the real files qmd 2.8.3 left in ~/.cache/qmd/models.
  assert.equal(hfFileName(EMBED), "hf_Qwen_Qwen3-Embedding-0.6B-Q8_0.gguf");
  assert.equal(hfFileName(RERANK), "hf_ggml-org_qwen3-reranker-0.6b-q8_0.gguf");
  // A file whose name is not the repo name keeps the repo in the name.
  assert.equal(hfFileName("hf:tobil/qmd-query-expansion-1.7B-gguf/qmd-query-expansion-1.7B-q4_k_m.gguf"), "hf_tobil_qmd-query-expansion-1.7B-q4_k_m.gguf");
  assert.equal(hfFileName("hf:user/Some-Repo/model.gguf"), "hf_user_Some-Repo_model.gguf");
});

test("model config: reads embed and rerank from qmd's YAML, quoted or with a comment", () => {
  assert.deepEqual(readModelConfig(`collections: {}\nmodels:\n  embed: ${EMBED}\n  rerank: "${RERANK}" # x\n`), { embed: EMBED, rerank: RERANK });
  assert.deepEqual(readModelConfig("collections: {}\n"), {});
});

test("GPU: Apple Silicon and Linux GPU devices count, a plain CPU does not", () => {
  assert.equal(detectGpu("darwin", "arm64", () => false).found, true);
  assert.equal(detectGpu("linux", "x64", (p) => p === "/dev/nvidia0").found, true);
  assert.equal(detectGpu("linux", "x64", (p) => p === "/dev/kfd").found, true);
  assert.equal(detectGpu("linux", "x64", () => false).found, false);
});

test("status: missing models, ready, off, and no QMD", () => {
  const f = fixture();
  let s = f.status();
  assert.equal(s.state, "needs-models");
  assert.deepEqual(s.models.map((m) => [m.role, m.present]), [["embed", false], ["rerank", false]]);
  assert.match(searchSummary(s) ?? "", /missing/);

  f.putModel(EMBED);
  f.putModel(RERANK);
  s = f.status();
  assert.equal(s.state, "ready");
  assert.equal(searchSummary(s), null);

  // A slow recall on this device is reported.
  writeLastRecall(42_000, f.env, f.root);
  s = f.status();
  assert.equal(s.slow, true);
  assert.match(searchSummary(s) ?? "", /42\.0 s/);

  assert.match(setSearch(f.vault, false, f.env, f.root), /Search is off/);
  assert.equal(f.status().state, "off");
  assert.equal(qmdOn(f.vault), false);
  assert.match(setSearch(f.vault, true, f.env, f.root), /Search is on/);
  assert.equal(f.status().state, "ready");
  assert.equal(f.status().slow, false, "turning search on again forgets the old timing");

  const bare = join(tempDir(), "vault");
  write(bare, "vault-manifest.json", "{}");
  assert.equal(searchStatus(bare, f.env, f.root).state, "no-qmd");
});

test("search on is refused while a model is missing", () => {
  const f = fixture();
  setSearch(f.vault, false, f.env, f.root);
  assert.throws(() => setSearch(f.vault, true, f.env, f.root), /Download them first/);
  assert.equal(f.status().state, "off");
});

test("park and unpark: rename once, then a symlink, so running qmd keeps its real path", () => {
  const f = fixture();
  const { pkg, off } = qmdPaths(f.vault);
  parkQmd(f.vault);
  assert.equal(existsSync(pkg), false);
  assert.equal(existsSync(join(off, "dist/cli/qmd.js")), true);
  unparkQmd(f.vault);
  assert.equal(lstatSync(pkg).isSymbolicLink(), true);
  assert.equal(readlinkSync(pkg), "qmd.off");
  assert.equal(realpathSync(join(pkg, "dist/cli/qmd.js")), realpathSync(join(off, "dist/cli/qmd.js")));
  parkQmd(f.vault); // removes only the link
  assert.equal(existsSync(pkg), false);
  assert.equal(existsSync(join(off, "dist/cli/qmd.js")), true);
  parkQmd(f.vault); // a second park is a no-op
  unparkQmd(f.vault);
  unparkQmd(f.vault); // a second unpark is a no-op
  assert.equal(qmdOn(f.vault), true);
});

// ---------- the download process against a fake Hugging Face ----------

interface FakeFile {
  body: Buffer;
  sha: string;
}

function fakeHf(files: Record<string, FakeFile>) {
  const seen: Array<{ method: string; path: string; range: string | undefined }> = [];
  const server: Server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? "").split("?")[0]!);
    seen.push({ method: req.method ?? "", path, range: req.headers.range });
    const cdn = path.startsWith("/cdn/");
    const key = cdn ? path.slice(5) : path.slice(1).replace("/resolve/main/", "/");
    const f = files[key];
    if (!f) {
      res.writeHead(404).end();
      return;
    }
    if (!cdn) {
      // Like Hugging Face: a redirect to the CDN, with the LFS sha256 and size on the redirect.
      res.writeHead(302, { location: `/cdn/${key}`, "x-linked-etag": `"${f.sha}"`, "x-linked-size": String(f.body.length) }).end();
      return;
    }
    const m = /bytes=(\d+)-/.exec(req.headers.range ?? "");
    if (m) {
      const start = Number(m[1]);
      res.writeHead(206, { "content-length": String(f.body.length - start), "content-range": `bytes ${start}-${f.body.length - 1}/${f.body.length}` });
      res.end(f.body.subarray(start));
    } else {
      res.writeHead(200, { "content-length": String(f.body.length) });
      res.end(f.body);
    }
  });
  return new Promise<{ endpoint: string; seen: typeof seen; close(): void }>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve({ endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, close: () => server.close() })),
  );
}

function gguf(size: number): FakeFile {
  const body = Buffer.concat([Buffer.from("GGUF"), randomBytes(size - 4)]);
  return { body, sha: createHash("sha256").update(body).digest("hex") };
}

async function waitDone(env: Record<string, string>, home: string, ms = 20_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const j = readJob(env, home);
    if (j && j.state !== "downloading") return j;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("download did not finish");
}

test("download: parks QMD, fetches both models in one process, checks sha256, then turns QMD on", async () => {
  const f = fixture();
  const embed = gguf(300_000);
  const rerank = gguf(200_000);
  const hf = await fakeHf({ "Qwen/Qwen3-Embedding-0.6B-GGUF/Qwen3-Embedding-0.6B-Q8_0.gguf": embed, "ggml-org/Qwen3-Reranker-0.6B-Q8_0-GGUF/qwen3-reranker-0.6b-q8_0.gguf": rerank });
  try {
    // A half-finished earlier download resumes with a Range request.
    const cache = modelCacheDir(f.env, f.root);
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(cache, hfFileName(RERANK) + ".part"), rerank.body.subarray(0, 50_000));

    startDownload(f.vault, process.execPath, { env: f.env, home: f.root, endpoint: hf.endpoint });
    // Right after the start om cannot see QMD, so no om session starts its own download.
    assert.equal(qmdOn(f.vault), false);
    assert.equal(f.status().state, "downloading");
    assert.match(searchSummary(f.status()) ?? "", /downloading \d+%/);
    assert.throws(() => startDownload(f.vault, process.execPath, { env: f.env, home: f.root, endpoint: hf.endpoint }), /already downloading/);

    const job = await waitDone(f.env, f.root);
    assert.equal(job.state, "done", job.error ?? "");
    assert.deepEqual(readFileSync(join(cache, hfFileName(EMBED))), embed.body);
    assert.deepEqual(readFileSync(join(cache, hfFileName(RERANK))), rerank.body);
    assert.equal(existsSync(join(cache, hfFileName(RERANK) + ".part")), false);
    assert.ok(hf.seen.some((r) => r.path.includes("qwen3-reranker") && r.range === "bytes=50000-"), "resumed the partial file");
    assert.equal(lstatSync(qmdPaths(f.vault).pkg).isSymbolicLink(), true);
    const s = f.status();
    assert.equal(s.state, "ready");
    assert.deepEqual(s.models.map((m) => m.sizeBytes), [300_000, 200_000]);
  } finally {
    hf.close();
  }
});

test("download: a wrong sha256 deletes the file, fails, and keeps search off", async () => {
  const f = fixture();
  f.putModel(EMBED); // already on disk: not downloaded again
  const bad = gguf(100_000);
  const hf = await fakeHf({ "ggml-org/Qwen3-Reranker-0.6B-Q8_0-GGUF/qwen3-reranker-0.6b-q8_0.gguf": { body: bad.body, sha: "0".repeat(64) } });
  try {
    startDownload(f.vault, process.execPath, { env: f.env, home: f.root, endpoint: hf.endpoint });
    const job = await waitDone(f.env, f.root);
    assert.equal(job.state, "failed");
    assert.match(job.error ?? "", /sha256 of hf_ggml-org_qwen3-reranker-0\.6b-q8_0\.gguf does not match/);
    const cache = modelCacheDir(f.env, f.root);
    assert.equal(existsSync(join(cache, hfFileName(RERANK))), false);
    assert.equal(existsSync(join(cache, hfFileName(RERANK) + ".part")), false);
    assert.equal(hf.seen.some((r) => r.path.includes("Qwen3-Embedding")), false, "the model on disk was not fetched");
    const s = f.status();
    assert.equal(s.state, "failed");
    assert.equal(s.qmdOn, false);
    assert.match(searchSummary(s) ?? "", /download failed/);
  } finally {
    hf.close();
  }
});
