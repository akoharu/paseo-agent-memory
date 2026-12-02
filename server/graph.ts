import type { EdgeKind, GraphEdge, GraphNode } from "../shared/contracts";
import { flagsFor, type VaultIndex } from "./vault";

/** Stable pseudo-random number in [0, 1) from a string. */
function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

/**
 * Build the graph and lay it out with a small force simulation.
 * Project hubs pull their notes into islands; wikilinks pull related notes together.
 * `previous` keeps positions stable between rebuilds, so the map does not jump.
 */
export function buildGraph(index: VaultIndex, previous?: Map<string, { x: number; y: number }>): Graph {
  // Project hubs, largest first.
  const projectCount = new Map<string, number>();
  for (const n of index.notes) for (const p of n.projects) projectCount.set(p, (projectCount.get(p) ?? 0) + 1);
  const projects = [...projectCount.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p);

  const nodes: GraphNode[] = [];
  const pos = new Map<string, number>();
  const hubAngle = new Map<string, number>();
  projects.forEach((p, i) => {
    // Golden-angle spiral keeps big projects central-ish and spreads small ones around.
    const angle = i * 2.39996;
    hubAngle.set(p, angle);
    const r = 140 + 520 * Math.sqrt((i + 0.5) / Math.max(projects.length, 1));
    const id = "project:" + p;
    pos.set(id, nodes.length);
    nodes.push({
      id,
      title: p,
      kind: "project",
      projects: [p],
      confidence: "unknown",
      date: "",
      modifiedAt: 0,
      degree: projectCount.get(p) ?? 0,
      flags: [],
      x: previous?.get(id)?.x ?? Math.cos(angle) * r,
      y: previous?.get(id)?.y ?? Math.sin(angle) * r,
    });
  });

  for (const n of index.notes) {
    const degree = (index.linksOut.get(n.id)?.size ?? 0) + (index.linksIn.get(n.id)?.size ?? 0);
    const prev = previous?.get(n.id);
    let x: number;
    let y: number;
    if (prev) {
      ({ x, y } = prev);
    } else {
      const hub = n.projects[0] ? nodes[pos.get("project:" + n.projects[0])!] : undefined;
      const a = hash01(n.id) * Math.PI * 2;
      const r = 30 + hash01(n.id + "r") * 120;
      x = (hub?.x ?? 0) + Math.cos(a) * r;
      y = (hub?.y ?? 0) + Math.sin(a) * r;
    }
    pos.set(n.id, nodes.length);
    nodes.push({
      id: n.id,
      title: n.title,
      kind: n.kind,
      projects: n.projects,
      confidence: n.confidence,
      date: n.date,
      modifiedAt: Math.round(n.modifiedAt),
      degree,
      flags: flagsFor(index, n),
      x,
      y,
    });
  }

  const edges: GraphEdge[] = [];
  const push = (a: string, b: string, kind: EdgeKind) => {
    const i = pos.get(a);
    const j = pos.get(b);
    if (i !== undefined && j !== undefined && i !== j) edges.push([i, j, kind]);
  };
  for (const [a, b] of index.links) push(a, b, "link");
  for (const [a, b] of index.supersedes) push(a, b, "supersedes");
  for (const n of index.notes) for (const p of n.projects) push(n.id, "project:" + p, "project");

  simulate(nodes, edges, previous && previous.size > 0 ? 60 : 260);
  normalize(nodes);
  return { nodes, edges };
}

function simulate(nodes: GraphNode[], edges: GraphEdge[], iterations: number): void {
  const n = nodes.length;
  if (n === 0) return;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const vx = new Float64Array(n);
  const vy = new Float64Array(n);
  const mass = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    xs[i] = nodes[i]!.x;
    ys[i] = nodes[i]!.y;
    mass[i] = nodes[i]!.kind === "project" ? 6 : 1;
  }

  // Spatial grid for repulsion, so the cost stays close to linear.
  const cell = 70;
  for (let it = 0; it < iterations; it++) {
    const alpha = 1 - it / iterations;
    const grid = new Map<string, number[]>();
    for (let i = 0; i < n; i++) {
      const k = Math.floor(xs[i]! / cell) + ":" + Math.floor(ys[i]! / cell);
      (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
    }
    for (let i = 0; i < n; i++) {
      const cx = Math.floor(xs[i]! / cell);
      const cy = Math.floor(ys[i]! / cell);
      for (let gx = cx - 1; gx <= cx + 1; gx++) {
        for (let gy = cy - 1; gy <= cy + 1; gy++) {
          const bucket = grid.get(gx + ":" + gy);
          if (!bucket) continue;
          for (const j of bucket) {
            if (j <= i) continue;
            let dx = xs[i]! - xs[j]!;
            let dy = ys[i]! - ys[j]!;
            let d2 = dx * dx + dy * dy;
            if (d2 < 0.01) {
              dx = (i % 7) - 3 + 0.1;
              dy = (j % 5) - 2 + 0.1;
              d2 = dx * dx + dy * dy;
            }
            if (d2 > cell * cell) continue;
            const f = (900 * alpha) / d2;
            vx[i]! += (dx * f) / mass[i]!;
            vy[i]! += (dy * f) / mass[i]!;
            vx[j]! -= (dx * f) / mass[j]!;
            vy[j]! -= (dy * f) / mass[j]!;
          }
        }
      }
    }
    for (const [a, b, kind] of edges) {
      const dx = xs[b]! - xs[a]!;
      const dy = ys[b]! - ys[a]!;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const rest = kind === "project" ? 90 : kind === "supersedes" ? 30 : 45;
      const k = kind === "project" ? 0.015 : 0.04;
      const f = (k * (d - rest) * alpha) / d;
      vx[a]! += (dx * f) / mass[a]!;
      vy[a]! += (dy * f) / mass[a]!;
      vx[b]! -= (dx * f) / mass[b]!;
      vy[b]! -= (dy * f) / mass[b]!;
    }
    for (let i = 0; i < n; i++) {
      // Weak pull to the center keeps islands from drifting away.
      vx[i]! -= xs[i]! * 0.002 * alpha;
      vy[i]! -= ys[i]! * 0.002 * alpha;
      vx[i]! *= 0.6;
      vy[i]! *= 0.6;
      const speed = Math.hypot(vx[i]!, vy[i]!);
      if (speed > 30) {
        vx[i]! *= 30 / speed;
        vy[i]! *= 30 / speed;
      }
      xs[i]! += vx[i]!;
      ys[i]! += vy[i]!;
    }
  }
  for (let i = 0; i < n; i++) {
    nodes[i]!.x = xs[i]!;
    nodes[i]!.y = ys[i]!;
  }
}

/** Fit the layout into -1000..1000 on the longer axis, centered. */
function normalize(nodes: GraphNode[]): void {
  if (nodes.length === 0) return;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x);
    maxY = Math.max(maxY, n.y);
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const scale = 2000 / Math.max(maxX - minX, maxY - minY, 1);
  for (const n of nodes) {
    n.x = Math.round((n.x - cx) * scale * 10) / 10;
    n.y = Math.round((n.y - cy) * scale * 10) / 10;
  }
}
