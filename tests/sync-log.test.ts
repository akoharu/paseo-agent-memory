import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRuns } from "../server/sync";

const LOG = [
  "2026-12-01T18:00:05+0700 claude memory sync: imported=2 updated=0 problems=0",
  "2026-12-01T18:00:10+0700 committed 36 files",
  "2026-12-01T18:00:13+0700 pushed a826647 to origin/local",
  "2026-12-02T09:00:01+0700 FAILED: git push rejected (remote ahead or no access to me/vault)",
  "2026-12-02T18:00:02+0700 nothing to push",
].join("\n");

test("sync log: runs are split by time gaps, newest first", () => {
  const runs = parseRuns(LOG, 10);
  assert.equal(runs.length, 3);
  assert.equal(runs[0]!.summary, "No changes to push");
  assert.equal(runs[1]!.ok, false);
  assert.match(runs[1]!.summary, /^Failed: git push rejected/);
  assert.equal(runs[2]!.commit, "a826647");
  assert.equal(runs[2]!.summary, "committed 36 files");
  assert.equal(runs[2]!.startedAt, "2026-12-01T11:00:05.000Z");
});

test("sync log: limit keeps the newest runs, empty log gives none", () => {
  assert.equal(parseRuns(LOG, 1).length, 1);
  assert.equal(parseRuns(LOG, 1)[0]!.summary, "No changes to push");
  assert.deepEqual(parseRuns("", 5), []);
});
