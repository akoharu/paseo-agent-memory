import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { branchProblem, sharedDirsProblem, type SyncDevices } from "../shared/devices";
import { dataDir } from "./plugin-sync";
import { expandHome, fileExists, run } from "./util";

/**
 * Git settings a vault needs when more than one device writes it:
 * - a pre-push guard, so a device can never push another device's branch;
 * - the merge driver for memory notes, when the vault has the script for it.
 */

export const hooksDir = () => join(dataDir(), "hooks");
const previousFile = () => join(hooksDir(), "previous");

const git = (vault: string, ...args: string[]) => run("git", ["-C", vault, ...args]);
const shq = (v: string) => `'${v.replace(/'/g, `'\\''`)}'`;

/**
 * core.hooksPath replaces the whole hooks folder, so every client hook gets this file.
 * It runs the hook of the same name from the folder that was in use before.
 */
const HOOK = String.raw`#!/bin/sh
# Written by the Agent memory Paseo plugin (Settings > Sync > Other devices).
here="$(cd "$(dirname "$0")" && pwd)"
name="$(basename "$0")"
prev="$(cat "$here/previous" 2>/dev/null)"
[ -n "$prev" ] || prev="$(git rev-parse --git-common-dir)/hooks"

if [ "$name" != pre-push ]; then
	[ -x "$prev/$name" ] || exit 0
	exec "$prev/$name" "$@"
fi

refuse() {
	echo "agent-memory: refused push to $1. $2" >&2
	exit 1
}
refs="$(cat)"
role="$(. "$here/../sync.env" 2>/dev/null && echo "$ROLE")"
own="$(. "$here/../sync.env" 2>/dev/null && echo "$PUSH_BRANCH")"
others="$(. "$here/../sync.env" 2>/dev/null && echo "$DEVICE_BRANCHES")"
[ -n "$role" ] || refuse "this repository" "The sync settings file is missing. Save the sync settings in Paseo again."
while read -r _local _sha remote _rsha; do
	case "$remote" in refs/heads/*) ;; *) continue ;; esac
	if [ "$role" = device ] && [ "$remote" != "refs/heads/$own" ]; then
		refuse "$remote" "This device pushes only $own."
	fi
	for b in $others; do
		[ "$remote" != "refs/heads/$b" ] || refuse "$remote" "That branch belongs to another device."
	done
done <<EOF
$refs
EOF
[ -x "$prev/$name" ] || exit 0
printf '%s\n' "$refs" | "$prev/$name" "$@"
`;

const HOOK_NAMES = [
  "pre-push", "pre-commit", "pre-merge-commit", "prepare-commit-msg", "commit-msg", "post-commit", "pre-rebase", "post-checkout",
  "post-merge", "post-rewrite", "pre-auto-gc", "applypatch-msg", "pre-applypatch", "post-applypatch",
];

async function hooksPath(vault: string): Promise<string> {
  return (await git(vault, "config", "--local", "--get", "core.hooksPath")).stdout.trim();
}

async function setConfig(vault: string, key: string, value: string): Promise<void> {
  const r = await git(vault, "config", "--local", key, value);
  if (r.code !== 0) throw new Error(`Could not set git config ${key}: ${r.stderr.trim()}`);
}

export async function installGuard(vault: string): Promise<void> {
  const dir = hooksDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const before = await hooksPath(vault);
  if (before !== dir) writeFileSync(previousFile(), before ? expandHome(before) : "");
  for (const name of HOOK_NAMES) {
    writeFileSync(join(dir, name), HOOK, { mode: 0o755 });
    chmodSync(join(dir, name), 0o755);
  }
  await setConfig(vault, "core.hooksPath", dir);
}

/** Put back the hooks folder that was in use before the guard. */
export async function removeGuard(vault: string): Promise<void> {
  if ((await hooksPath(vault)) !== hooksDir()) return;
  let before = "";
  try {
    before = readFileSync(previousFile(), "utf8").trim();
  } catch {
    /* no record: git's default folder */
  }
  if (before) await setConfig(vault, "core.hooksPath", before);
  else await git(vault, "config", "--local", "--unset", "core.hooksPath");
}

const driverScript = (vault: string) => join(vault, ".scripts", "merge-memory.py");

/** The vault's .gitattributes names the driver; git config on each device says how to run it. */
export async function installMergeDriver(vault: string): Promise<boolean> {
  if (!fileExists(driverScript(vault))) return false;
  await setConfig(vault, "merge.om-memory.name", "om memory notes: join superseded_by lists");
  await setConfig(vault, "merge.om-memory.driver", `python3 ${shq(driverScript(vault))} %O %A %B`);
  return true;
}

export async function deviceState(vault: string) {
  return {
    guardOn: (await hooksPath(vault)) === hooksDir(),
    canMergeDriver: fileExists(driverScript(vault)),
    mergeDriverOn: (await git(vault, "config", "--local", "--get", "merge.om-memory.driver")).stdout.trim() !== "",
    suggestedBranch: hostname().split(".")[0]!.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "second-device",
  };
}

/** Throws a plain message when the choice cannot work. Runs before anything is written. */
export function checkDevices(d: SyncDevices, mainBranch: string, push: boolean): void {
  if (d.role === "single") return;
  if (!push) throw new Error("Turn on Push to GitHub. Devices share memories through the repository.");
  if (!mainBranch) throw new Error("Set the main branch first.");
  const names = d.role === "device" ? [d.ownBranch] : d.deviceBranches;
  if (names.length === 0) throw new Error("Add the branch of at least one other device.");
  for (const n of names) {
    const problem = branchProblem(n, mainBranch);
    if (problem) throw new Error(problem);
  }
  const shared = d.role === "device" ? sharedDirsProblem(d.sharedClaudeDirs) : null;
  if (shared) throw new Error(shared);
}
