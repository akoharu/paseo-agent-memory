import { Platform } from "react-native";

/**
 * Interactive canvas graph for web and the desktop app (Electron).
 * Paseo's rule: DOM code lives only in client/web.ts and every export checks Platform.OS.
 * Phones use the React Native fallback in graph-view.tsx.
 *
 * The plugin typechecks without the DOM library, so DOM objects are typed loosely here.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Dom = any;

export interface CanvasNode {
  id: string;
  title: string;
  kind: "memory" | "work" | "brain" | "reference" | "project";
  x: number;
  y: number;
  degree: number;
  color: string;
  inferred: boolean;
  superseded: boolean;
}

export interface CanvasEdge {
  a: number;
  b: number;
  kind: "link" | "supersedes" | "project";
}

export interface CanvasStyle {
  background: string;
  foreground: string;
  muted: string;
  border: string;
  accent: string;
  warning: string;
  surface: string;
}

export interface CanvasState {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  focus: Set<string> | null;
  selected: string | null;
  fresh: Set<string>;
  style: CanvasStyle;
}

export interface GraphController {
  update(state: CanvasState): void;
  zoomBy(factor: number): void;
  fit(): void;
  centerOn(id: string): void;
  reheat(): void;
  destroy(): void;
}

interface SimNode extends CanvasNode {
  vx: number;
  vy: number;
  fx: number | null;
  fy: number | null;
  r: number;
}

const radiusOf = (n: CanvasNode) => (n.kind === "project" ? 16 + Math.min(Math.sqrt(n.degree) * 1.4, 22) : 5 + Math.min(Math.sqrt(n.degree) * 2.2, 12));

export function graphCanvasSupported(): boolean {
  return Platform.OS === "web" && typeof (globalThis as Dom).document !== "undefined";
}

export function mountGraphCanvas(
  host: unknown,
  initial: CanvasState,
  events: { onSelect(id: string | null): void; onOpen(id: string): void; onHover?(id: string | null): void },
): GraphController | null {
  if (!graphCanvasSupported() || !host) return null;
  const g = globalThis as Dom;
  const doc = g.document;
  const el = host as Dom;
  if (typeof el.appendChild !== "function") return null;

  const canvas = doc.createElement("canvas");
  canvas.style.position = "absolute";
  canvas.style.inset = "0";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.touchAction = "none";
  canvas.style.cursor = "grab";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Memory graph. Drag to move, scroll to zoom, click a dot to select it, double-click to open it.");
  el.appendChild(canvas);
  const ctx = canvas.getContext("2d");

  let state = initial;
  let nodes: SimNode[] = [];
  let byId = new Map<string, number>();
  let neighbors: Array<Set<number>> = [];
  let width = 0;
  let height = 0;
  let dpr = 1;
  let k = 0.3;
  let tx = 0;
  let ty = 0;
  let alpha = 0.25;
  let alphaTarget = 0;
  let hover: number | null = null;
  let frame: number | null = null;
  let anim: { from: [number, number, number]; to: [number, number, number]; t0: number; ms: number } | null = null;
  let fitted = false;
  /** Indices that pass the current filter. Null means no filter: everything is visible and clickable. */
  let visible: Set<number> | null = null;
  let focusKey = "";
  const isHidden = (i: number) => visible !== null && !visible.has(i);

  function rebuild(next: CanvasState) {
    const old = new Map(nodes.map((n) => [n.id, n]));
    nodes = next.nodes.map((n) => {
      const prev = old.get(n.id);
      return {
        ...n,
        x: prev?.x ?? n.x,
        y: prev?.y ?? n.y,
        vx: prev?.vx ?? 0,
        vy: prev?.vy ?? 0,
        fx: prev?.fx ?? null,
        fy: prev?.fy ?? null,
        r: radiusOf(n),
      };
    });
    byId = new Map(nodes.map((n, i) => [n.id, i]));
    neighbors = nodes.map(() => new Set<number>());
    for (const e of next.edges) {
      if (e.kind === "project") continue;
      neighbors[e.a]?.add(e.b);
      neighbors[e.b]?.add(e.a);
    }
  }
  rebuild(initial);
  computeVisible(initial);

  function computeVisible(next: CanvasState) {
    visible = next.focus ? new Set([...next.focus].map((id) => byId.get(id)).filter((x): x is number => x !== undefined)) : null;
  }

  // ---------- simulation (same forces as the server layout, so the start is already calm) ----------
  function tick() {
    const n = nodes.length;
    const cell = 70;
    const grid = new Map<number, number[]>();
    const key = (x: number, y: number) => (Math.floor(x / cell) + 4096) * 8192 + (Math.floor(y / cell) + 4096);
    for (let i = 0; i < n; i++) {
      const p = nodes[i]!;
      const kk = key(p.x, p.y);
      const b = grid.get(kk);
      if (b) b.push(i);
      else grid.set(kk, [i]);
    }
    for (let i = 0; i < n; i++) {
      const p = nodes[i]!;
      const cx = Math.floor(p.x / cell);
      const cy = Math.floor(p.y / cell);
      for (let gx = cx - 1; gx <= cx + 1; gx++) {
        for (let gy = cy - 1; gy <= cy + 1; gy++) {
          const b = grid.get((gx + 4096) * 8192 + (gy + 4096));
          if (!b) continue;
          for (const j of b) {
            if (j <= i) continue;
            const q = nodes[j]!;
            let dx = p.x - q.x;
            let dy = p.y - q.y;
            let d2 = dx * dx + dy * dy;
            if (d2 < 0.01) {
              dx = Math.random() - 0.5;
              dy = Math.random() - 0.5;
              d2 = dx * dx + dy * dy;
            }
            if (d2 > cell * cell) continue;
            const f = (900 * alpha) / d2;
            const mp = p.kind === "project" ? 6 : 1;
            const mq = q.kind === "project" ? 6 : 1;
            p.vx += (dx * f) / mp;
            p.vy += (dy * f) / mp;
            q.vx -= (dx * f) / mq;
            q.vy -= (dy * f) / mq;
          }
        }
      }
    }
    for (const e of state.edges) {
      const p = nodes[e.a];
      const q = nodes[e.b];
      if (!p || !q) continue;
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const rest = e.kind === "project" ? 90 : e.kind === "supersedes" ? 30 : 45;
      const s = e.kind === "project" ? 0.015 : 0.04;
      const f = (s * (d - rest) * alpha) / d;
      const mp = p.kind === "project" ? 6 : 1;
      const mq = q.kind === "project" ? 6 : 1;
      p.vx += (dx * f) / mp;
      p.vy += (dy * f) / mp;
      q.vx -= (dx * f) / mq;
      q.vy -= (dy * f) / mq;
    }
    for (const p of nodes) {
      if (p.fx !== null && p.fy !== null) {
        p.x = p.fx;
        p.y = p.fy;
        p.vx = 0;
        p.vy = 0;
        continue;
      }
      p.vx -= p.x * 0.002 * alpha;
      p.vy -= p.y * 0.002 * alpha;
      p.vx *= 0.6;
      p.vy *= 0.6;
      const sp = Math.hypot(p.vx, p.vy);
      if (sp > 30) {
        p.vx *= 30 / sp;
        p.vy *= 30 / sp;
      }
      p.x += p.vx;
      p.y += p.vy;
    }
    alpha += (alphaTarget - alpha) * 0.03;
  }

  // ---------- drawing ----------
  function withAlpha(color: string, a: number): string {
    ctx.globalAlpha = a;
    return color;
  }

  function draw(now: number) {
    const s = state.style;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = s.background;
    ctx.fillRect(0, 0, width, height);
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * (width / 2 + tx), dpr * (height / 2 + ty));

    const sel = state.selected !== null ? byId.get(state.selected) ?? null : null;
    const active = hover ?? sel;
    const lit = active !== null ? new Set([...neighbors[active]!].filter((j) => !isHidden(j))) : null;
    const focusIdx = visible;
    const isDim = (i: number) => (active !== null ? i !== active && !lit!.has(i) : false);
    const edgeShown = (a: number, b: number) => !isHidden(a) && !isHidden(b);

    // Edges: one batched path for quiet links, then the highlighted ones on top.
    ctx.lineWidth = 1.1 / k;
    ctx.strokeStyle = withAlpha(s.muted, active !== null ? 0.06 : focusIdx ? 0.35 : 0.22);
    ctx.beginPath();
    for (const e of state.edges) {
      if (e.kind !== "link" || !edgeShown(e.a, e.b)) continue;
      const p = nodes[e.a]!;
      const q = nodes[e.b]!;
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
    }
    ctx.stroke();
    ctx.strokeStyle = withAlpha(s.warning, 0.75);
    ctx.lineWidth = 1.8 / k;
    ctx.beginPath();
    for (const e of state.edges) {
      if (e.kind !== "supersedes" || !edgeShown(e.a, e.b)) continue;
      const p = nodes[e.a]!;
      const q = nodes[e.b]!;
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
    }
    ctx.stroke();
    if (active !== null) {
      ctx.strokeStyle = withAlpha(s.accent, 0.9);
      ctx.lineWidth = 1.6 / k;
      ctx.beginPath();
      for (const e of state.edges) {
        if (e.kind !== "link" || !edgeShown(e.a, e.b)) continue;
        const on = e.a === active || e.b === active;
        if (!on) continue;
        const p = nodes[e.a]!;
        const q = nodes[e.b]!;
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(q.x, q.y);
      }
      ctx.stroke();
    }

    // Nodes.
    const pulse = 0.5 + 0.5 * Math.sin(now / 320);
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]!;
      // Filtered out: project hubs stay as faint landmarks, every other note disappears.
      if (isHidden(i) && (n.kind !== "project" || n.degree === 0)) continue;
      const dim = isDim(i) || isHidden(i);
      const base = isHidden(i) ? 0.25 : dim ? 0.13 : 1;
      if (state.fresh.has(n.id) && !dim) {
        ctx.globalAlpha = 0.25 + 0.35 * pulse;
        ctx.fillStyle = s.accent;
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r + (5 + 5 * pulse) / k, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      if (n.kind === "project") {
        ctx.globalAlpha = base;
        ctx.fillStyle = s.background;
        ctx.fill();
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = n.color;
        ctx.stroke();
      } else if (n.superseded) {
        ctx.globalAlpha = base * 0.8;
        ctx.fillStyle = s.surface;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = s.muted;
        ctx.stroke();
      } else if (n.kind === "work") {
        ctx.globalAlpha = base;
        ctx.fillStyle = s.background;
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = n.color;
        ctx.stroke();
      } else {
        ctx.globalAlpha = base * (n.inferred ? 0.6 : 1);
        ctx.fillStyle = n.color;
        ctx.fill();
      }
      if (i === sel || i === hover) {
        ctx.globalAlpha = 1;
        ctx.lineWidth = 2.5 / k;
        ctx.strokeStyle = s.foreground;
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r + 3 / k, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Labels in screen space, so text stays sharp and the same size at every zoom.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const zoomLabels = Math.max(0, Math.min(1, (k * 3.2 - 1.4) / 1.2)); // fade in while zooming in
    const drawn: Array<[number, number, number, number]> = [];
    const overlaps = (box: [number, number, number, number]) =>
      drawn.some((b) => box[0] < b[0] + b[2] && box[0] + box[2] > b[0] && box[1] < b[1] + b[3] && box[1] + box[3] > b[1]);
    /** force: always draw (hovered or selected). Otherwise try below, then above the node, and skip if both overlap. */
    const labeled = new Set<number>();
    const label = (i: number, strong: boolean, a: number, force = false) => {
      if (labeled.has(i)) return;
      labeled.add(i);
      const n = nodes[i]!;
      const sx = n.x * k + width / 2 + tx;
      const r = n.r * k;
      const cy = n.y * k + height / 2 + ty;
      if (sx < -200 || sx > width + 200 || cy < -40 || cy > height + 40) return;
      const text = n.kind === "project" ? `${n.title} · ${n.degree}` : n.title.length > 48 ? n.title.slice(0, 46) + "…" : n.title;
      ctx.font = `${strong ? 600 : 400} ${n.kind === "project" ? 13 : 12}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      const w = ctx.measureText(text).width;
      const x = Math.max(4, Math.min(width - w - 12, sx - w / 2 - 4));
      const below: [number, number, number, number] = [x, cy + r + 3, w + 8, 18];
      const above: [number, number, number, number] = [x, cy - r - 21, w + 8, 18];
      const box = force || !overlaps(below) ? below : !overlaps(above) ? above : null;
      if (!box) return;
      drawn.push(box);
      ctx.globalAlpha = a * 0.85;
      ctx.fillStyle = s.background;
      ctx.fillRect(box[0], box[1], box[2], box[3]);
      ctx.globalAlpha = a;
      ctx.fillStyle = strong ? s.foreground : s.muted;
      ctx.fillText(text, box[0] + 4 + w / 2, box[1] + 2);
    };
    if (active !== null) {
      label(active, true, 1, true);
      for (const j of lit!) label(j, false, 1);
    }
    const hubs = nodes.map((_, i) => i).filter((i) => nodes[i]!.kind === "project").sort((a, b) => nodes[b]!.degree - nodes[a]!.degree);
    for (const i of hubs) {
      if (isHidden(i) && nodes[i]!.degree === 0) continue;
      label(i, true, isDim(i) || isHidden(i) ? 0.35 : 1);
    }
    if (visible && visible.size <= 40) {
      for (const i of visible) if (nodes[i]!.kind !== "project") label(i, false, 1);
    }
    if (zoomLabels > 0) {
      const order = nodes.map((_, i) => i).filter((i) => nodes[i]!.kind !== "project" && !isDim(i) && !isHidden(i)).sort((a, b) => nodes[b]!.degree - nodes[a]!.degree);
      for (const i of order) label(i, false, zoomLabels);
    }
    ctx.globalAlpha = 1;
  }

  function loop(now: number) {
    frame = null;
    if (anim) {
      const t = Math.min(1, (now - anim.t0) / anim.ms);
      const e = 1 - Math.pow(1 - t, 3);
      k = anim.from[0] + (anim.to[0] - anim.from[0]) * e;
      tx = anim.from[1] + (anim.to[1] - anim.from[1]) * e;
      ty = anim.from[2] + (anim.to[2] - anim.from[2]) * e;
      if (t >= 1) anim = null;
    }
    const moving = alpha > 0.004 || alphaTarget > 0;
    if (moving) tick();
    draw(now);
    if (moving || anim || state.fresh.size > 0) schedule();
  }

  function schedule() {
    if (frame === null) frame = g.requestAnimationFrame(loop);
  }

  // ---------- view helpers ----------
  function bounds(only: Set<number> | null = null) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of only ? [...only].map((i) => nodes[i]!) : nodes) {
      minX = Math.min(minX, n.x - n.r);
      minY = Math.min(minY, n.y - n.r);
      maxX = Math.max(maxX, n.x + n.r);
      maxY = Math.max(maxY, n.y + n.r);
    }
    return { minX, minY, maxX, maxY };
  }

  function fitView(animate: boolean, only: Set<number> | null = null) {
    if (!nodes.length || !width || !height) return;
    if (only && only.size === 0) return;
    const b = bounds(only);
    // Keep a single note or a tight group from zooming in too far.
    const kk = Math.min(width / (b.maxX - b.minX + 160), height / (b.maxY - b.minY + 160), 2.2);
    const to: [number, number, number] = [kk, -((b.minX + b.maxX) / 2) * kk, -((b.minY + b.maxY) / 2) * kk];
    if (animate) anim = { from: [k, tx, ty], to, t0: g.performance.now(), ms: 450 };
    else [k, tx, ty] = to;
    schedule();
  }

  function resize() {
    const rect = el.getBoundingClientRect();
    width = rect.width;
    height = rect.height;
    dpr = g.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    if (!fitted && width > 0) {
      fitted = true;
      fitView(false);
    }
    schedule();
  }
  const observer = typeof g.ResizeObserver === "function" ? new g.ResizeObserver(resize) : null;
  observer?.observe(el);
  resize();

  // ---------- input ----------
  const toWorld = (cx: number, cy: number) => {
    const rect = canvas.getBoundingClientRect();
    return { x: (cx - rect.left - width / 2 - tx) / k, y: (cy - rect.top - height / 2 - ty) / k, sx: cx - rect.left, sy: cy - rect.top };
  };
  function pick(wx: number, wy: number): number | null {
    let best: number | null = null;
    let bestD = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      if (isHidden(i)) continue;
      const n = nodes[i]!;
      const d = Math.hypot(n.x - wx, n.y - wy) - n.r;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best !== null && bestD * k < 8 ? best : null;
  }

  let drag: { mode: "node" | "pan"; index: number | null; startX: number; startY: number; tx: number; ty: number; moved: boolean; id: number } | null = null;

  const onDown = (ev: Dom) => {
    if (ev.button !== 0) return;
    const w = toWorld(ev.clientX, ev.clientY);
    const i = pick(w.x, w.y);
    canvas.setPointerCapture?.(ev.pointerId);
    drag = { mode: i === null ? "pan" : "node", index: i, startX: ev.clientX, startY: ev.clientY, tx, ty, moved: false, id: ev.pointerId };
    canvas.style.cursor = "grabbing";
    anim = null;
  };
  const onMove = (ev: Dom) => {
    if (drag && drag.id === ev.pointerId) {
      const dx = ev.clientX - drag.startX;
      const dy = ev.clientY - drag.startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (drag.mode === "pan") {
        tx = drag.tx + dx;
        ty = drag.ty + dy;
      } else if (drag.index !== null && drag.moved) {
        const w = toWorld(ev.clientX, ev.clientY);
        const n = nodes[drag.index]!;
        n.fx = w.x;
        n.fy = w.y;
        alphaTarget = 0.3;
        if (alpha < 0.1) alpha = 0.1;
      }
      schedule();
      return;
    }
    const w = toWorld(ev.clientX, ev.clientY);
    const i = pick(w.x, w.y);
    if (i !== hover) {
      hover = i;
      canvas.style.cursor = i === null ? "grab" : "pointer";
      events.onHover?.(i === null ? null : nodes[i]!.id);
      schedule();
    }
  };
  const onUp = (ev: Dom) => {
    if (!drag || drag.id !== ev.pointerId) return;
    const d = drag;
    drag = null;
    canvas.style.cursor = hover === null ? "grab" : "pointer";
    if (d.mode === "node" && d.index !== null) {
      const n = nodes[d.index]!;
      n.fx = null;
      n.fy = null;
      alphaTarget = 0;
    }
    if (!d.moved) events.onSelect(d.index === null ? null : nodes[d.index]!.id);
    schedule();
  };
  const onDouble = (ev: Dom) => {
    const w = toWorld(ev.clientX, ev.clientY);
    const i = pick(w.x, w.y);
    if (i !== null) events.onOpen(nodes[i]!.id);
  };
  const onWheel = (ev: Dom) => {
    ev.preventDefault();
    const w = toWorld(ev.clientX, ev.clientY);
    const factor = Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.0015));
    const nk = Math.max(0.05, Math.min(12, k * factor));
    // Keep the point under the cursor still.
    tx = w.sx - width / 2 - w.x * nk;
    ty = w.sy - height / 2 - w.y * nk;
    k = nk;
    anim = null;
    schedule();
  };
  const onLeave = () => {
    if (hover !== null) {
      hover = null;
      events.onHover?.(null);
      schedule();
    }
  };
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("dblclick", onDouble);
  canvas.addEventListener("wheel", onWheel, { passive: false });

  schedule();

  return {
    update(next) {
      const structural = next.nodes !== state.nodes || next.edges !== state.edges;
      state = next;
      if (structural) {
        const added = next.nodes.some((n) => !byId.has(n.id));
        rebuild(next);
        if (added) alpha = Math.max(alpha, 0.15);
      }
      computeVisible(next);
      // When the filter changes, fly to what it shows (or back to the whole graph).
      const key = next.focus ? [...next.focus].sort().join("|") : "";
      if (key !== focusKey) {
        focusKey = key;
        if (hover !== null && isHidden(hover)) hover = null;
        fitView(true, visible);
      }
      schedule();
    },
    zoomBy(f) {
      anim = { from: [k, tx, ty], to: [Math.max(0.05, Math.min(12, k * f)), tx * f, ty * f], t0: g.performance.now(), ms: 220 };
      schedule();
    },
    fit() {
      fitView(true, visible);
    },
    centerOn(id) {
      const i = byId.get(id);
      if (i === undefined) return;
      const n = nodes[i]!;
      const nk = Math.max(k, 1.2);
      anim = { from: [k, tx, ty], to: [nk, -n.x * nk, -n.y * nk], t0: g.performance.now(), ms: 500 };
      schedule();
    },
    reheat() {
      alpha = 0.6;
      schedule();
    },
    destroy() {
      if (frame !== null) g.cancelAnimationFrame(frame);
      observer?.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("dblclick", onDouble);
      canvas.removeEventListener("wheel", onWheel);
      canvas.remove();
    },
  };
}
