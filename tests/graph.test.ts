import assert from "node:assert/strict";
import { test } from "node:test";
import { buildGraph } from "../server/graph";
import { buildIndex } from "../server/vault";
import { demoVault } from "./helpers";

test("graph: valid edges, one hub per project, layout inside -1000..1000", () => {
  const index = buildIndex(demoVault());
  const g = buildGraph(index);
  const hubs = g.nodes.filter((n) => n.kind === "project").map((n) => n.title).sort();
  assert.deepEqual(hubs, ["data-pipeline", "infra", "mobile-app", "payments-api", "storefront"]);
  for (const [a, b] of g.edges) {
    assert.ok(g.nodes[a] && g.nodes[b] && a !== b);
  }
  for (const n of g.nodes) {
    assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y));
    assert.ok(Math.abs(n.x) <= 1001 && Math.abs(n.y) <= 1001);
  }
});

test("graph: the same vault gives the same layout, and a warm start keeps nodes near their old place", () => {
  const index = buildIndex(demoVault());
  const a = buildGraph(index);
  const b = buildGraph(index);
  assert.deepEqual(a.nodes.map((n) => [n.x, n.y]), b.nodes.map((n) => [n.x, n.y]));
  const warm = buildGraph(index, new Map(a.nodes.map((n) => [n.id, { x: n.x, y: n.y }])));
  const moved = warm.nodes.map((n, i) => Math.hypot(n.x - a.nodes[i]!.x, n.y - a.nodes[i]!.y));
  const median = moved.sort((x, y) => x - y)[Math.floor(moved.length / 2)]!;
  assert.ok(median < 150, `median move ${median}`);
});
