import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { archiveBatch, classifyOmReply, editItem, listBatches, newProposalsFile, parseBatch, proposalsDir, saveItems } from "../server/proposals";
import { tempDir } from "./helpers";

// The proposals store lives under PASEO_HOME, read on each call; point it at a temp folder.
process.env.PASEO_HOME = tempDir("am-home-");

const good = (title: string) =>
  JSON.stringify({ title, body: "A lesson body that is long enough for om to accept it.", confidence: "verified", verification: "Checked.", scope: "general" });

test("parse: good lines become items, bad and partial lines are counted, defaults fill in", () => {
  const b = parseBatch("2026-12-04T10-36-00-000Z-process-inbox", [good("One"), "{not json", '{"title":"x"}', JSON.stringify({ title: "Two items", body: "Body long enough to pass the schema check." })].join("\n"));
  assert.equal(b.task, "process-inbox");
  assert.equal(b.createdAt, "2026-12-04T10:36:00.000Z");
  assert.equal(b.items.length, 2);
  assert.equal(b.invalidLines, 2);
  assert.equal(b.items[1]!.confidence, "inferred");
  assert.equal(b.items[1]!.scope, "project");
  assert.equal(b.items[0]!.status, "new");
});

test("om replies map to a status", () => {
  assert.equal(classifyOmReply("Recorded: memories/2026/12/x.md\nScope: general").status, "saved");
  assert.match(classifyOmReply("Recorded: m.md\nScope: general\n\nWarnings:\n- scope is \"general\" but no generality was given.").message, /Warning: scope is "general"/);
  assert.equal(classifyOmReply("Not recorded: a near-identical memory already exists (91% similar).\n...").status, "duplicate");
  assert.equal(classifyOmReply("Refused:\n- body is 33 chars; a memory needs at least 40.").status, "failed");
  assert.match(classifyOmReply("Refused:\n- body is 33 chars").message, /body is 33 chars/);
  assert.equal(classifyOmReply("Preview (nothing written):").status, "failed");
});

test("save: each picked item goes to om once, results are kept, saved items are not sent again", async () => {
  const path = newProposalsFile("review-inferred");
  writeFileSync(path, [good("Alpha"), good("Beta"), good("Gamma")].join("\n") + "\n");
  const id = path.split("/").pop()!.replace(/\.jsonl$/, "");
  const sent: string[] = [];
  const replies: Record<string, string> = { Alpha: "Recorded: a.md", Beta: "Not recorded: a near-identical memory already exists (95% similar).", Gamma: "Refused:\n- bad" };
  const remember = async (args: Record<string, unknown>) => {
    sent.push(String(args.title));
    assert.equal(args.index, undefined); // UI fields never reach om
    return replies[String(args.title)]!;
  };
  const r = await saveItems(id, [0, 1, 2], remember);
  assert.deepEqual(r.map((x) => x.status), ["saved", "duplicate", "failed"]);
  await saveItems(id, [0, 2], remember);
  assert.deepEqual(sent, ["Alpha", "Beta", "Gamma", "Gamma"]);
  const batch = listBatches().find((b) => b.id === id)!;
  assert.deepEqual(batch.items.map((i) => i.status), ["saved", "duplicate", "failed"]);
});

test("edit: the user's version replaces the agent's text, then archive moves the batch away", () => {
  const path = newProposalsFile("set-projects");
  writeFileSync(path, good("Original title") + "\n");
  const id = path.split("/").pop()!.replace(/\.jsonl$/, "");
  editItem(id, 0, { title: "Edited title", body: "Edited body that is long enough to be saved by om.", confidence: "inferred", scope: "project", projects: ["p"] });
  const item = listBatches().find((b) => b.id === id)!.items[0]!;
  assert.equal(item.title, "Edited title");
  assert.deepEqual(item.projects, ["p"]);
  assert.match(readFileSync(path, "utf8"), /Original title/); // the agent's file is never rewritten
  archiveBatch(id);
  assert.equal(listBatches().some((b) => b.id === id), false);
  assert.ok(existsSync(join(proposalsDir(), "done", `${id}.jsonl`)));
});

test("ids from the client are checked", () => {
  assert.throws(() => archiveBatch("../../etc/passwd"), /Invalid batch id/);
});

test("skip: items get a reason and are never sent to om later", async () => {
  const { skipItems } = await import("../server/proposals");
  const path = newProposalsFile("process-inbox");
  writeFileSync(path, [good("Keep"), good("Drop")].join("\n") + "\n");
  const id = path.split("/").pop()!.replace(/\.jsonl$/, "");
  skipItems(id, [1], "No evidence in the source record.");
  const sent: string[] = [];
  await saveItems(id, [0], async (a) => (sent.push(String(a.title)), "Recorded: x.md"));
  const items = listBatches().find((b) => b.id === id)!.items;
  assert.deepEqual(items.map((i) => [i.status, i.message]), [["saved", "Recorded: x.md"], ["skipped", "No evidence in the source record."]]);
  assert.deepEqual(sent, ["Keep"]);
});
