import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { downloadBytes } from "../shared/contracts";
import { hfFileName, modelCacheDir, pluginDataDir, SIZE_RETRY_MS, searchStatus, searchStatusWithSizes, searchSummary } from "../server/search-models";
import { tempDir, write } from "./helpers";

const EMBED = "hf:ggml-org/embeddinggemma-300M-GGUF/embeddinggemma-300M-Q8_0.gguf";
const RERANK = "hf:ggml-org/Qwen3-Reranker-0.6B-Q8_0-GGUF/qwen3-reranker-0.6b-q8_0.gguf";
const SIZES: Record<string, number> = {
  "ggml-org/embeddinggemma-300M-GGUF/embeddinggemma-300M-Q8_0.gguf": 328_576_032,
  "ggml-org/Qwen3-Reranker-0.6B-Q8_0-GGUF/qwen3-reranker-0.6b-q8_0.gguf": 639_153_184,
};
const NO_GPU = { found: false, reason: "No GPU found." };

function fixture() {
  const root = tempDir("am-sizes-");
  const vault = join(root, "vault");
  write(vault, "vault-manifest.json", JSON.stringify({ qmd_index: "test-index" }));
  write(vault, ".claude/scripts/node_modules/@tobilu/qmd/dist/cli/qmd.js", "// qmd\n");
  const env = { XDG_CACHE_HOME: join(root, "cache"), QMD_CONFIG_DIR: join(root, "qmdcfg"), PASEO_HOME: join(root, "paseo") };
  write(env.QMD_CONFIG_DIR, "test-index.yml", `models:\n  embed: ${EMBED}\n  rerank: ${RERANK}\n`);
  return { root, vault, env };
}

/** Like Hugging Face: HEAD on resolve/main answers a redirect with X-Linked-Size (and a small Content-Length). */
function fakeHf(mode: "ok" | "down") {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? "").split("?")[0]!);
    seen.push(`${req.method} ${path}`);
    const size = SIZES[path.slice(1).replace("/resolve/main/", "/")];
    if (mode === "down") return void res.writeHead(503).end();
    if (!size) return void res.writeHead(404).end();
    res.writeHead(302, { location: "/cdn/x", "x-linked-size": String(size), "content-length": "1234" }).end();
  });
  return new Promise<{ endpoint: string; seen: string[]; close(): void }>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve({ endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, close: () => server.close() })),
  );
}

test("sizes before the first download: one HEAD per model, kept in the plugin data folder", async () => {
  const f = fixture();
  const hf = await fakeHf("ok");
  try {
    // Without a lookup the size is unknown, so the hint can only say "the models".
    assert.equal(downloadBytes(searchStatus(f.vault, f.env, f.root, NO_GPU)), 0);

    const s = await searchStatusWithSizes(f.vault, f.env, f.root, NO_GPU, { endpoint: hf.endpoint });
    assert.equal(s.state, "needs-models");
    assert.deepEqual(s.models.map((m) => m.sizeBytes), [328_576_032, 639_153_184], "X-Linked-Size, not the redirect's Content-Length");
    assert.equal(downloadBytes(s), 967_729_216);
    assert.match(searchSummary(s) ?? "", /missing \(968 MB\)/);
    assert.equal(hf.seen.filter((r) => r.startsWith("HEAD")).length, 2);
    assert.ok(existsSync(join(pluginDataDir(f.env, f.root), "search-sizes.json")));

    // Later calls (and the plain sync status for the overview) read the saved sizes, with no request.
    await searchStatusWithSizes(f.vault, f.env, f.root, NO_GPU, { endpoint: hf.endpoint });
    assert.equal(downloadBytes(searchStatus(f.vault, f.env, f.root, NO_GPU)), 967_729_216);
    assert.equal(hf.seen.length, 2);
  } finally {
    hf.close();
  }
});

test("sizes: a model on disk counts by its file and is not asked for; the hint names only what is left", async () => {
  const f = fixture();
  write(modelCacheDir(f.env, f.root), hfFileName(EMBED), "GGUF" + "x".repeat(96));
  const hf = await fakeHf("ok");
  try {
    const s = await searchStatusWithSizes(f.vault, f.env, f.root, NO_GPU, { endpoint: hf.endpoint });
    assert.deepEqual(s.models.map((m) => [m.present, m.sizeBytes]), [[true, 100], [false, 639_153_184]]);
    assert.equal(downloadBytes(s), 639_153_184);
    assert.deepEqual(hf.seen, ["HEAD /ggml-org/Qwen3-Reranker-0.6B-Q8_0-GGUF/resolve/main/qwen3-reranker-0.6b-q8_0.gguf"]);
  } finally {
    hf.close();
  }
});

test("sizes: when Hugging Face is down the status still answers, and it does not ask again for a while", async () => {
  const f = fixture();
  const hf = await fakeHf("down");
  try {
    const now = Date.now();
    const s = await searchStatusWithSizes(f.vault, f.env, f.root, NO_GPU, { endpoint: hf.endpoint, now });
    assert.equal(s.state, "needs-models");
    assert.equal(downloadBytes(s), 0);
    assert.equal(hf.seen.length, 2);
    const saved = JSON.parse(readFileSync(join(pluginDataDir(f.env, f.root), "search-sizes.json"), "utf8"));
    assert.equal(Object.keys(saved.failed).length, 2);

    await searchStatusWithSizes(f.vault, f.env, f.root, NO_GPU, { endpoint: hf.endpoint, now: now + 60_000 });
    assert.equal(hf.seen.length, 2, "no new HEAD within the retry time");
    await searchStatusWithSizes(f.vault, f.env, f.root, NO_GPU, { endpoint: hf.endpoint, now: now + SIZE_RETRY_MS + 1 });
    assert.equal(hf.seen.length, 4, "asks again after the retry time");
  } finally {
    hf.close();
  }
});

test("sizes: no request when the models are on disk or QMD is missing", async () => {
  const f = fixture();
  write(modelCacheDir(f.env, f.root), hfFileName(EMBED), "GGUF1234");
  write(modelCacheDir(f.env, f.root), hfFileName(RERANK), "GGUF5678");
  const hf = await fakeHf("ok");
  try {
    assert.equal((await searchStatusWithSizes(f.vault, f.env, f.root, NO_GPU, { endpoint: hf.endpoint })).state, "ready");
    const bare = join(tempDir(), "vault");
    write(bare, "vault-manifest.json", "{}");
    assert.equal((await searchStatusWithSizes(bare, f.env, f.root, NO_GPU, { endpoint: hf.endpoint })).state, "no-qmd");
    assert.equal(hf.seen.length, 0);
  } finally {
    hf.close();
  }
});
