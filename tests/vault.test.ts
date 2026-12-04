import assert from "node:assert/strict";
import { test } from "node:test";
import { buildIndex, flagsFor, parseFrontmatter, readLayout, searchNotes } from "../server/vault";
import { demoVault, tempDir, write } from "./helpers";

test("frontmatter: scalars, quotes, inline arrays with commas in quotes, and dash lists", () => {
  const { fm, body } = parseFrontmatter(
    ['---', 'date: 2026-11-02', 'description: "A, B: c"', 'projects: ["alpha", "beta"]', "aliases: ['x, y', z]", "tags:", "  - memory", "  - 'lesson'", "---", "", "# Title", "Body"].join("\n"),
  );
  assert.equal(fm.date, "2026-11-02");
  assert.equal(fm.description, "A, B: c");
  assert.deepEqual(fm.projects, ["alpha", "beta"]);
  assert.deepEqual(fm.aliases, ["x, y", "z"]);
  assert.deepEqual(fm.tags, ["memory", "lesson"]);
  assert.match(body, /# Title/);
});

test("frontmatter: a note without frontmatter keeps its whole text as body", () => {
  const { fm, body } = parseFrontmatter("# Only a title\n");
  assert.deepEqual(fm, {});
  assert.equal(body, "# Only a title\n");
});

test("demo vault: every wikilink resolves and the flags add up", () => {
  const index = buildIndex(demoVault());
  assert.ok(index.notes.length > 200);
  const unresolved = index.notes.flatMap((n) => n.rawLinks).filter((l) => !index.names.has(l.toLowerCase()));
  assert.deepEqual(unresolved, []);
  assert.equal(index.supersedes.length, 8);
  const inbox = index.notes.filter((n) => flagsFor(index, n).includes("inbox"));
  assert.equal(inbox.length, 34);
  const superseded = index.notes.filter((n) => flagsFor(index, n).includes("superseded"));
  assert.equal(superseded.length, 8);
  // A replaced memory is never also counted as inferred or as having no links.
  for (const n of superseded) assert.ok(!flagsFor(index, n).includes("inferred") && !flagsFor(index, n).includes("orphan"));
});

test("links: aliases, headings, and labels resolve; links inside code are ignored", () => {
  const root = tempDir();
  write(root, "vault-manifest.json", "{}");
  write(root, "memories/2026/01/a.md", '---\naliases: ["alpha-note"]\nprojects: ["p"]\n---\n# Alpha\n');
  write(root, "memories/2026/01/b.md", "---\nprojects: [\"p\"]\n---\n# Beta\nSee [[alpha-note#Why|the alpha]] and `[[not-a-link]]`.\n```\n[[also-not]]\n```\n");
  const index = buildIndex(root);
  assert.deepEqual(index.links, [["memories/2026/01/b.md", "memories/2026/01/a.md"]]);
});

test("layout: folder names come from vault-manifest.json", () => {
  const root = tempDir();
  write(root, "vault-manifest.json", JSON.stringify({ memory_root: "mem", mcp_inbox: "incoming" }));
  write(root, "mem/x.md", "---\nprojects: [\"p\"]\nconfidence: inferred\n---\n# X\n");
  write(root, "incoming/w.md", "---\nsource_repo: p\n---\n# Work\n");
  assert.deepEqual(readLayout(root), { memoryRoot: "mem", inbox: "incoming" });
  const index = buildIndex(root);
  const kinds = Object.fromEntries(index.notes.map((n) => [n.id, n.kind]));
  assert.deepEqual(kinds, { "mem/x.md": "memory", "incoming/w.md": "work" });
  assert.ok(flagsFor(index, index.byId.get("incoming/w.md")!).includes("inbox"));
  assert.ok(flagsFor(index, index.byId.get("mem/x.md")!).includes("inferred"));
});

test("layout: unsafe manifest values fall back to the defaults", () => {
  const root = tempDir();
  write(root, "vault-manifest.json", JSON.stringify({ memory_root: "../etc", mcp_inbox: 3 }));
  assert.deepEqual(readLayout(root), { memoryRoot: "memories", inbox: "inbox" });
});

test("search: every word must match, title matches rank first", () => {
  const index = buildIndex(demoVault());
  const hits = searchNotes(index, "webhooks idempotent", 10);
  assert.ok(hits.length >= 1);
  assert.match(hits[0]!.title, /Webhooks/);
  assert.deepEqual(searchNotes(index, "zzzz-no-such-word", 10), []);
  assert.deepEqual(searchNotes(index, "a", 10), []); // one-letter words are ignored
});
