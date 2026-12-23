import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { platform } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { findVaultJobs, jobLoaded, saveSchedule, setJobEnabled, syncStatus } from "../server/sync";
import { demoVault, tempDir } from "./helpers";

/** A fake crontab command that keeps its text in a file, so no test touches the real crontab. */
function fakeCrontab(initial: string | null, failRead = false) {
  const dir = tempDir("am-cron-");
  const file = join(dir, "tab");
  if (initial !== null) writeFileSync(file, initial);
  writeFileSync(
    join(dir, "crontab"),
    `#!/bin/sh
if [ "$1" = -l ]; then
  ${failRead ? 'echo "crontab: permission denied" >&2; exit 1' : ":"}
  [ -f '${file}' ] || { echo "no crontab for me" >&2; exit 1; }
  cat '${file}'
else cat > '${file}'; fi
`,
    { mode: 0o755 },
  );
  process.env.PATH = dir + delimiter + process.env.PATH;
  return { dir, text: () => (existsSync(file) ? readFileSync(file, "utf8") : null) };
}

const skip = platform() === "linux" ? false : "cron is used on Linux only";

test("Linux schedule: saved in the crontab, shown in the status, and older cron jobs can be turned off", { skip }, async () => {
  const vault = demoVault();
  const old = join(tempDir(), "sync.sh");
  writeFileSync(old, `cd ${vault}\ngit push\n`);
  const cron = fakeCrontab(`5 4 * * * /usr/bin/backup\n17 * * * * ${old} >> /tmp/x.log 2>&1\n`);
  const script = join(cron.dir, "vault-sync.sh");
  writeFileSync(script, "#!/bin/bash\n");
  const cfg = { vault, label: "sh.paseo.agent-memory.sync", scriptPath: script, logPath: join(cron.dir, "logs", "s.log") };
  const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, minute: 17 }));

  assert.equal(await saveSchedule(cfg, true, hourly), "Schedule saved: every hour at :17.");
  const s = await syncStatus(cfg);
  assert.deepEqual([s.scheduler, s.supported, s.installed, s.loaded, s.running, s.problem], ["cron", true, true, true, false, null]);
  assert.deepEqual(s.times, hourly);
  mkdirSync(join(cron.dir, "sync.lock"));
  assert.equal((await syncStatus(cfg)).running, true, "the lock folder means a run is going on");

  const jobs = await findVaultJobs(vault);
  assert.equal(jobs.length, 1, "the backup job and the plugin's own block are not listed");
  await setJobEnabled(jobs[0]!, false);
  assert.equal(await jobLoaded(jobs[0]!), false);
  assert.match(cron.text()!, /^#off 17 \* \* \* \* /m);
  assert.match(cron.text()!, /^5 4 \* \* \* \/usr\/bin\/backup$/m);
});

test("Linux schedule: works with no crontab yet, and never writes after a failed read", { skip }, async () => {
  const vault = demoVault();
  const empty = fakeCrontab(null);
  const script = join(empty.dir, "vault-sync.sh");
  writeFileSync(script, "#!/bin/bash\n");
  const cfg = { vault, label: "sh.paseo.agent-memory.sync", scriptPath: script, logPath: join(empty.dir, "s.log") };
  await saveSchedule(cfg, true, [{ hour: 9, minute: 0 }]);
  assert.match(empty.text()!, /^0 9 \* \* \* /m);

  const broken = fakeCrontab("5 4 * * * /usr/bin/backup\n", true);
  await assert.rejects(saveSchedule(cfg, true, [{ hour: 9, minute: 0 }]), /Could not read the crontab: crontab: permission denied/);
  assert.equal(broken.text(), "5 4 * * * /usr/bin/backup\n");
});
