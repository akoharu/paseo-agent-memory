import assert from "node:assert/strict";
import { test } from "node:test";
import { cronCommand, cronLines, foreignLines, parseBlock, withBlock, withForeignLine } from "../server/cron";

const LABEL = "sh.paseo.agent-memory.sync";
const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, minute: 17 }));
const CMD = cronCommand(["/bin/bash", "/data/it's here/vault-sync.sh"], "/data/100%.log");

test("cron: a block is added, read back, and replaced, and other lines stay as they were", () => {
  const before = "MAILTO=''\n# my jobs\n0 3 * * * /usr/bin/backup --all\n";
  const one = withBlock(before, LABEL, cronLines(hourly, CMD), true);
  assert.ok(one.startsWith(before), "other lines are untouched");
  assert.match(one, /^17 \* \* \* \* '\/bin\/bash' '\/data\/it'\\''s here\/vault-sync\.sh' >> '\/data\/100\\%\.log' 2>&1$/m);
  assert.deepEqual(parseBlock(one, LABEL), { times: hourly, enabled: true, command: CMD });

  const times = [{ hour: 9, minute: 0 }, { hour: 9, minute: 30 }, { hour: 18, minute: 0 }];
  const two = withBlock(one, LABEL, cronLines(times, CMD), true);
  assert.deepEqual(parseBlock(two, LABEL)?.times, times);
  assert.equal(two.split(">>> " + LABEL).length, 2, "one block only");
  assert.ok(two.startsWith(before));
});

test("cron: a turned-off block keeps its times and has no active line", () => {
  const off = withBlock("", LABEL, cronLines(hourly, CMD), false);
  assert.deepEqual(parseBlock(off, LABEL), { times: hourly, enabled: false, command: CMD });
  assert.ok(off.split("\n").every((l) => l === "" || l.startsWith("#")));
});

test("cron: a block without its end line is refused, so nothing after it is lost", () => {
  const broken = withBlock("", LABEL, cronLines(hourly, CMD), true).split("\n").slice(0, 2).join("\n") + "\n0 1 * * * /keep/me\n";
  assert.throws(() => withBlock(broken, LABEL, [], true), /no end line/);
});

test("cron: another job line can be turned off and on again without a change to the rest", () => {
  const text = withBlock("0 3 * * * /usr/bin/backup\n17 * * * * /home/me/sync.sh\n", LABEL, cronLines(hourly, CMD), true);
  const lines = foreignLines(text);
  assert.deepEqual(lines.map((l) => l.line), ["0 3 * * * /usr/bin/backup", "17 * * * * /home/me/sync.sh"], "our own block is not listed");
  const off = withForeignLine(text, lines[1]!.id, false);
  assert.match(off, /^#off 17 \* \* \* \* \/home\/me\/sync\.sh$/m);
  assert.equal(foreignLines(off)[1]!.enabled, false);
  assert.equal(foreignLines(off)[1]!.id, lines[1]!.id);
  assert.equal(withForeignLine(off, lines[1]!.id, true), text);
});
