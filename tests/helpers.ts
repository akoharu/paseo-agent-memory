import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { makeDemoVault } from "../server/demo-vault";

export function tempDir(prefix = "am-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** The fictional Acme vault, built fresh for a test. */
export function demoVault(registry = true): string {
  const root = join(tempDir(), "vault");
  makeDemoVault(root, { registry });
  return root;
}

export function write(root: string, rel: string, text: string): void {
  const p = join(root, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
}
