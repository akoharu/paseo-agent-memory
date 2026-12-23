import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { MAIN, SECOND, world } from "./device-world";
import { write } from "./helpers";

test("devices: the merge driver from the vault joins changes that a plain merge refuses", async () => {
  const w = world();
  const main = await w.device("main", MAIN);
  const second = await w.device("second", SECOND);
  write(second.vault, "memories/old.md", "# Old\nsuperseded_by: [S]\n");
  second.sync();
  write(main.vault, "memories/old.md", "# Old\nsuperseded_by: [M]\n");
  const r = main.sync();
  assert.equal(r.status, 0, r.out);
  assert.match(readFileSync(join(main.vault, "memories/old.md"), "utf8"), /superseded_by: \[M, S\]/);
});

test("devices: a real conflict fails the run by name, still backs up, and leaves no half merge", async () => {
  const w = world();
  const main = await w.device("main", MAIN);
  const second = await w.device("second", SECOND);
  write(second.vault, "notes.md", "second\n");
  second.sync();
  write(main.vault, "notes.md", "main\n");
  const r = main.sync();
  assert.equal(r.status, 1);
  assert.match(r.out, /FAILED: could not merge build-server \(conflict in notes\.md\)/);
  assert.equal(w.head("main"), main.git("rev-parse", "HEAD"), "main's own commit is on GitHub");
  assert.equal(main.git("status", "--porcelain"), "");
  assert.equal(readFileSync(join(main.vault, "notes.md"), "utf8"), "main\n");

  const s = second.sync();
  assert.equal(s.status, 1);
  assert.match(s.out, /FAILED: could not merge main \(conflict in notes\.md\)/);
});
