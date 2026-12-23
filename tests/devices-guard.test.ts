import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { SINGLE_DEVICE } from "../shared/devices";
import { MAIN, SECOND, world } from "./device-world";
import { write } from "./helpers";

test("devices: a single device still pushes its own branch and merges nothing (control)", async () => {
  const w = world();
  const second = await w.device("second", SECOND);
  write(second.vault, "memories/s.md", "# S\n");
  second.sync();
  const one = await w.device("one", SINGLE_DEVICE);
  write(one.vault, "memories/o.md", "# O\n");
  const r = one.sync();
  assert.equal(r.status, 0, r.out);
  assert.equal(w.head("main"), one.git("rev-parse", "HEAD"));
  assert.ok(!existsSync(join(one.vault, "memories/s.md")));
  assert.doesNotMatch(r.out, /merged/);
});

test("push guard: each device can push only what is its own", async () => {
  const w = world();
  const main = await w.device("main", MAIN);
  const second = await w.device("second", SECOND);
  // New commits, so every push below has something to send (git skips the hook when nothing changes).
  const commit = (d: typeof main, message: string) => d.git("commit", "-q", "--allow-empty", "-m", message);
  commit(second, "from second");
  const refused = second.push("HEAD:refs/heads/main");
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /refused push to refs\/heads\/main\. This device pushes only build-server/);
  assert.equal(second.push("HEAD:refs/heads/build-server").status, 0);
  main.git("pull", "-q", "origin", "build-server");
  commit(main, "from main");
  const other = main.push("HEAD:refs/heads/build-server");
  assert.equal(other.status, 1);
  assert.match(other.stderr, /belongs to another device/);
  assert.equal(main.push(":refs/heads/build-server").status, 1, "a delete is refused too");
  assert.equal(main.push("HEAD:refs/heads/main").status, 0);
});
