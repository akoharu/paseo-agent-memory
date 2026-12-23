import { z } from "zod";

/** What this device does when more than one device writes the same vault. */
export const SyncDevices = z.object({
  /**
   * "single": only this device writes the vault. It pushes the vault's branch.
   * "main": also merges the branches in deviceBranches before each push.
   * "device": pushes only ownBranch, and merges the main branch.
   */
  role: z.enum(["single", "main", "device"]).default("single"),
  /** Role "device": the branch on GitHub that only this device pushes. */
  ownBranch: z.string().default(""),
  /** Role "main": the branches other devices push. */
  deviceBranches: z.array(z.string()).max(20).default([]),
  /**
   * "<Claude project folder>=<project id>", comma separated. For a device whose Claude memory folder started as a
   * copy of another device's folder: both devices then update the same notes. Passed as OM_CLAUDE_SHARED_DIRS.
   */
  sharedClaudeDirs: z.string().default(""),
});
export type SyncDevices = z.infer<typeof SyncDevices>;

export const SINGLE_DEVICE: SyncDevices = { role: "single", ownBranch: "", deviceBranches: [], sharedClaudeDirs: "" };

/** Why a device branch name cannot be used, or null. */
export function branchProblem(name: string, mainBranch: string): string | null {
  if (!name) return "Give this device's branch a name.";
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(name) || /\.\.|\/\/|\/\.|[./]$|\.lock(\/|$)/.test(name))
    return `"${name}" is not a branch name git accepts. Use letters, numbers, dots, dashes, and slashes.`;
  if (name === mainBranch) return `"${name}" is the main branch. A second device needs its own branch.`;
  return null;
}

/** Why the shared folders text cannot be used, or null. */
export function sharedDirsProblem(text: string): string | null {
  for (const pair of text.split(",").map((p) => p.trim()).filter(Boolean)) {
    if (!/^[A-Za-z0-9._-]+\s*=\s*[a-z0-9][a-z0-9._-]*$/.test(pair)) return `"${pair}" is not in the form folder=project.`;
  }
  return null;
}
