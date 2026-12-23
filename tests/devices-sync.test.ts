import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { MAIN, SECOND, world } from "./device-world";
import { write } from "./helpers";

test("devices: a memory from each device reaches the other one, each through its own branch", async () => {
  const w = world();
  const main = await w.device("main", MAIN);
  const second = await w.device("second", SECOND);
  const start = w.head("main");
  write(second.vault, "memories/from-second.md", "# S\n");
  write(main.vault, "memories/from-main.md", "# M\n");

  const s1 = second.sync();
  assert.equal(s1.status, 0, s1.out);
  assert.equal(w.head("main"), start, "the second device did not push main");
  assert.equal(w.head("build-server"), second.git("rev-parse", "HEAD"));
  assert.match(second.git("log", "-1", "--format=%s"), /from build-server \(1 files\)$/);

  const m1 = main.sync();
  assert.equal(m1.status, 0, m1.out);
  assert.match(m1.out, /merged build-server at \w+ \(1 files\)/);
  assert.ok(existsSync(join(main.vault, "memories/from-second.md")));
  assert.equal(w.head("main"), main.git("rev-parse", "HEAD"));

  const s2 = second.sync();
  assert.equal(s2.status, 0, s2.out);
  assert.ok(existsSync(join(second.vault, "memories/from-main.md")));
  assert.equal(w.head("build-server"), w.head("main"), "both branches end at the same commit");
});

test("devices: the main device runs when the other device has not pushed yet", async () => {
  const w = world();
  const main = await w.device("main", MAIN);
  const r = main.sync();
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /no branch build-server on acme-dev\/vault yet/);
});
