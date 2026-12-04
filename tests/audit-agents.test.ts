import assert from "node:assert/strict";
import { test } from "node:test";
import { agentPrompt } from "../server/agents";
import { activityByDay, readAudit, readRegistry, registrySupported } from "../server/audit";
import { buildIndex } from "../server/vault";
import { demoVault, tempDir, write } from "./helpers";

test("audit: rows parse, torn lines are skipped, and days add up", () => {
  const root = tempDir();
  const now = new Date().toISOString();
  write(root, ".claude/om-mcp-audit.jsonl", [JSON.stringify({ action: "recall", caller: "a", at: now }), JSON.stringify({ action: "remember", caller: "a", at: now }), '{"action":"rec'].join("\n"));
  const rows = readAudit(root);
  assert.equal(rows.length, 2);
  const today = activityByDay(rows, 3).at(-1)!;
  assert.equal(today.recall, 1);
  assert.equal(today.remember, 1);
});

test("registry: only offered when the vault has om-projects.json or a patched om", () => {
  assert.equal(registrySupported(demoVault(false)), false);
  const withRegistry = demoVault(true);
  assert.equal(registrySupported(withRegistry), true);
  assert.equal(Object.keys(readRegistry(withRegistry).remotes).length, 5);
  const patched = tempDir();
  write(patched, ".claude/scripts/lib/mcp-caller.ts", 'export const PROJECT_REGISTRY = "om-projects.json";');
  assert.equal(registrySupported(patched), true);
});

test("agent prompts: use the vault's folder names and keep the om rules", () => {
  const root = tempDir();
  write(root, "vault-manifest.json", JSON.stringify({ memory_root: "mem", mcp_inbox: "incoming" }));
  write(root, "incoming/w.md", "---\nsource_repo: p\n---\n# Work\n");
  write(root, "mem/x.md", '---\nprojects: ["p"]\nconfidence: inferred\n---\n# X fact\n');
  const index = buildIndex(root);
  const inbox = agentPrompt("process-inbox", index, ["p"]);
  assert.match(inbox.prompt, /File the work records in incoming\//);
  assert.match(inbox.prompt, /Never edit or delete files under mem\//);
  assert.match(inbox.prompt, /Known project ids: p\./);
  assert.match(agentPrompt("review-inferred", index, []).prompt, /- X fact \(mem\/x\.md\)/);
  assert.throws(() => agentPrompt("correct-note", index, [], "mem/x.md", ""), /corrected fact/);
  assert.match(agentPrompt("correct-note", index, [], "mem/x.md", 'It is "Y" now').prompt, /^\/om-correct "It is 'Y' now"/);
});
