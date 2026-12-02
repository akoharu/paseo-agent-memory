import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type GestureResponderEvent, type LayoutChangeEvent, PanResponder, Text, View } from "react-native";
import type { GraphEdge, GraphNode } from "../shared/contracts";
import { IconButton, type Theme } from "./kit";
import { type CanvasEdge, type CanvasNode, type CanvasState, type GraphController, graphCanvasSupported, mountGraphCanvas } from "./web";

/**
 * Memory graph drawn with plain React Native views, so it works on desktop, web, and phones.
 * The server computes the layout; this view only pans, zooms, highlights, and picks.
 * Children ignore touches; the container finds the nearest node to a tap.
 */

const SPAN = 2150; // layout units across the fitted view (server lays out in -1000..1000)

export interface GraphViewProps {
  theme: Theme;
  nodes: GraphNode[];
  edges: GraphEdge[];
  colorOf(project: string | undefined): string;
  /** Indices to keep bright. Null means everything is bright. */
  focus: Set<number> | null;
  selected: number | null;
  /** Indices of notes changed since the user last looked. */
  fresh: Set<number>;
  onSelect(index: number | null): void;
  /** Double-click (web) opens the note. */
  onOpen?(index: number): void;
  /** Change the nonce to fly the view to a node. */
  centerRequest?: { index: number; nonce: number } | null;
  height: number;
  compact?: boolean;
  /** Per-project note counts under the current filter. Hub labels and sizes follow them. */
  hubCounts?: Map<string, number> | null;
}

/** Web and desktop get the interactive canvas; phones get the React Native view graph. */
export function GraphView(props: GraphViewProps) {
  const { nodes, hubCounts } = props;
  // Project hubs show how many notes pass the filter, so "api · 342" becomes "api · 140" for inferred facts.
  const shown = useMemo(
    () => (hubCounts ? nodes.map((n) => (n.kind === "project" ? { ...n, degree: hubCounts.get(n.title) ?? 0 } : n)) : nodes),
    [nodes, hubCounts],
  );
  const next = { ...props, nodes: shown };
  return graphCanvasSupported() ? <CanvasGraphView {...next} /> : <NativeGraphView {...next} />;
}

function CanvasGraphView({ theme, nodes, edges, colorOf, focus, selected, fresh, onSelect, onOpen, centerRequest, height, compact }: GraphViewProps) {
  const hostRef = useRef<View>(null);
  const controller = useRef<GraphController | null>(null);
  const handlers = useRef({ onSelect, onOpen, nodes });
  handlers.current = { onSelect, onOpen, nodes };
  const c = theme.colors;

  const canvasNodes = useMemo<CanvasNode[]>(
    () =>
      nodes.map((n) => ({
        id: n.id,
        title: n.title,
        kind: n.kind,
        x: n.x,
        y: n.y,
        degree: n.degree,
        color: n.kind === "brain" || n.kind === "reference" ? c.foreground : colorOf(n.projects[0]),
        inferred: n.confidence === "inferred",
        superseded: n.flags.includes("superseded"),
      })),
    [nodes, colorOf, c.foreground],
  );
  const canvasEdges = useMemo<CanvasEdge[]>(() => edges.map(([a, b, kind]) => ({ a, b, kind })), [edges]);
  const state = useMemo<CanvasState>(
    () => ({
      nodes: canvasNodes,
      edges: canvasEdges,
      focus: focus ? new Set([...focus].map((i) => nodes[i]?.id).filter((x): x is string => !!x)) : null,
      selected: selected !== null ? nodes[selected]?.id ?? null : null,
      fresh: new Set([...fresh].map((i) => nodes[i]?.id).filter((x): x is string => !!x)),
      style: {
        background: c.surface1,
        foreground: c.foreground,
        muted: c.foregroundMuted,
        border: c.border,
        accent: c.accent,
        warning: c.statusWarning,
        surface: c.surface2,
      },
    }),
    [canvasNodes, canvasEdges, focus, selected, fresh, nodes, c],
  );
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    const ctl = mountGraphCanvas(hostRef.current, stateRef.current, {
      onSelect: (id) => {
        const i = id === null ? -1 : handlers.current.nodes.findIndex((n) => n.id === id);
        handlers.current.onSelect(i >= 0 ? i : null);
      },
      onOpen: (id) => {
        const i = handlers.current.nodes.findIndex((n) => n.id === id);
        if (i >= 0) handlers.current.onOpen?.(i);
      },
    });
    controller.current = ctl;
    return () => {
      ctl?.destroy();
      controller.current = null;
    };
  }, []);

  useEffect(() => {
    controller.current?.update(state);
  }, [state]);

  useEffect(() => {
    if (!centerRequest) return;
    const id = nodes[centerRequest.index]?.id;
    if (id) controller.current?.centerOn(id);
  }, [centerRequest, nodes]);

  return (
    <View>
      <View style={{ height, borderRadius: 12, overflow: "hidden", backgroundColor: c.surface1, borderWidth: 1, borderColor: c.border }}>
        <View ref={hostRef} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} />
        <View style={{ position: "absolute", top: 10, right: 10, gap: 6 }}>
          <IconButton theme={theme} icon="Plus" label="Zoom in" onPress={() => controller.current?.zoomBy(1.5)} />
          <IconButton theme={theme} icon="Minus" label="Zoom out" onPress={() => controller.current?.zoomBy(1 / 1.5)} />
          <IconButton theme={theme} icon="Maximize" label="Fit the whole graph" onPress={() => controller.current?.fit()} />
          <IconButton theme={theme} icon="Atom" label="Shake the layout" onPress={() => controller.current?.reheat()} />
          {selected !== null ? (
            <IconButton theme={theme} icon="LocateFixed" label="Center on the selected note" onPress={() => nodes[selected] && controller.current?.centerOn(nodes[selected]!.id)} />
          ) : null}
        </View>
        {!compact ? <Legend theme={theme} floating hint="Drag to move · scroll to zoom · drag a dot · double-click to open" /> : null}
      </View>
      {compact ? <Legend theme={theme} /> : null}
    </View>
  );
}

function radiusOf(n: GraphNode): number {
  if (n.kind === "project") return 22 + Math.min(Math.sqrt(n.degree) * 1.6, 26);
  return 7 + Math.min(Math.sqrt(n.degree) * 2.6, 14);
}

function NativeGraphView({ theme, nodes, edges, colorOf, focus, selected, fresh, onSelect, height, compact }: GraphViewProps) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState({ zoom: 1, tx: 0, ty: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const fit = size.w && size.h ? Math.min(size.w, size.h) / SPAN : 0.3;
  const k = fit * view.zoom;
  const kRef = useRef(k);
  kRef.current = k;
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const focusRef = useRef(focus);
  focusRef.current = focus;

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height: h } = e.nativeEvent.layout;
    setSize({ w: width, h });
  }, []);

  const pick = useCallback((x: number, y: number) => {
    const { w, h } = sizeRef.current;
    const { tx, ty } = viewRef.current;
    const kk = kRef.current;
    const lx = (x - w / 2 - tx) / kk;
    const ly = (y - h / 2 - ty) / kk;
    let best = -1;
    let bestD = Infinity;
    const list = nodesRef.current;
    const only = focusRef.current;
    for (let i = 0; i < list.length; i++) {
      if (only && !only.has(i)) continue;
      const n = list[i]!;
      const d = Math.hypot(n.x - lx, n.y - ly) - radiusOf(n);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    // Accept a tap within 14 screen pixels of the node edge.
    onSelectRef.current(best >= 0 && bestD * kk < 14 ? best : null);
  }, []);

  const gesture = useRef({ tx: 0, ty: 0, zoom: 1, pinch: 0 });
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          gesture.current = { ...viewRef.current, pinch: 0 };
        },
        onPanResponderMove: (e: GestureResponderEvent, g) => {
          const touches = e.nativeEvent.touches;
          if (touches && touches.length === 2) {
            const d = Math.hypot(touches[0]!.pageX - touches[1]!.pageX, touches[0]!.pageY - touches[1]!.pageY);
            if (!gesture.current.pinch) gesture.current.pinch = d;
            const zoom = clamp(gesture.current.zoom * (d / gesture.current.pinch), 0.6, 8);
            setView((v) => ({ ...v, zoom }));
            return;
          }
          setView((v) => ({ ...v, tx: gesture.current.tx + g.dx, ty: gesture.current.ty + g.dy }));
        },
        onPanResponderRelease: (e, g) => {
          if (Math.abs(g.dx) + Math.abs(g.dy) < 5 && !gesture.current.pinch) {
            pick(e.nativeEvent.locationX, e.nativeEvent.locationY);
          }
        },
        onPanResponderTerminationRequest: () => true,
      }),
    [pick],
  );

  const zoomBy = (f: number) =>
    setView((v) => {
      const zoom = clamp(v.zoom * f, 0.6, 8);
      const r = zoom / v.zoom;
      return { zoom, tx: v.tx * r, ty: v.ty * r };
    });

  const centerOn = (i: number | null) => {
    if (i === null) return;
    const n = nodes[i];
    if (!n) return;
    setView((v) => {
      const zoom = Math.max(v.zoom, 2.4);
      const kk = fit * zoom;
      return { zoom, tx: -n.x * kk, ty: -n.y * kk };
    });
  };

  const muted = theme.colors.foregroundMuted;

  return (
    <View>
    <View
      onLayout={onLayout}
      style={{ height, borderRadius: 12, overflow: "hidden", backgroundColor: theme.colors.surface1, borderWidth: 1, borderColor: theme.colors.border }}
      accessible
      accessibilityLabel={`Memory graph with ${nodes.length} notes. Drag to move, use the zoom buttons, tap a dot to open a note.`}
    >
      <View style={{ flex: 1 }} {...responder.panHandlers}>
        {size.w > 0 ? (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: size.w / 2,
              top: size.h / 2,
              width: 0,
              height: 0,
              transform: [{ translateX: view.tx }, { translateY: view.ty }, { scale: k }],
            }}
          >
            <EdgeLayer nodes={nodes} edges={edges} focus={focus} line={muted} warn={theme.colors.statusWarning} />
            <NodeLayer nodes={nodes} theme={theme} colorOf={colorOf} focus={focus} selected={selected} fresh={fresh} />
            <LabelLayer nodes={nodes} edges={edges} theme={theme} k={k} selected={selected} focus={focus} />
          </View>
        ) : null}
      </View>
      <View style={{ position: "absolute", top: 10, right: 10, gap: 6 }}>
        <IconButton theme={theme} icon="Plus" label="Zoom in" onPress={() => zoomBy(1.4)} />
        <IconButton theme={theme} icon="Minus" label="Zoom out" onPress={() => zoomBy(1 / 1.4)} />
        <IconButton theme={theme} icon="Maximize" label="Fit the whole graph" onPress={() => setView({ zoom: 1, tx: 0, ty: 0 })} />
        {selected !== null ? <IconButton theme={theme} icon="LocateFixed" label="Center on the selected note" onPress={() => centerOn(selected)} /> : null}
      </View>
      {!compact ? <Legend theme={theme} floating /> : null}
    </View>
    {compact ? <Legend theme={theme} /> : null}
    </View>
  );
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

const EdgeLayer = memo(function EdgeLayer({
  nodes,
  edges,
  focus,
  line,
  warn,
}: {
  nodes: GraphNode[];
  edges: GraphEdge[];
  focus: Set<number> | null;
  line: string;
  warn: string;
}) {
  return (
    <>
      {edges.map(([a, b, kind], i) => {
        if (kind === "project") return null;
        const p = nodes[a];
        const q = nodes[b];
        if (!p || !q) return null;
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        const len = Math.hypot(dx, dy);
        if (len < 1) return null;
        const lit = !focus || (focus.has(a) && focus.has(b));
        if (!lit) return null;
        const thick = kind === "supersedes" ? 3.5 : 2.2;
        return (
          <View
            key={i}
            style={{
              position: "absolute",
              left: (p.x + q.x) / 2 - len / 2,
              top: (p.y + q.y) / 2 - thick / 2,
              width: len,
              height: thick,
              backgroundColor: kind === "supersedes" ? warn : line,
              opacity: lit ? (kind === "supersedes" ? 0.8 : 0.32) : 0.05,
              transform: [{ rotate: `${Math.atan2(dy, dx)}rad` }],
            }}
          />
        );
      })}
    </>
  );
});

const NodeLayer = memo(function NodeLayer({
  nodes,
  theme,
  colorOf,
  focus,
  selected,
  fresh,
}: {
  nodes: GraphNode[];
  theme: Theme;
  colorOf(project: string | undefined): string;
  focus: Set<number> | null;
  selected: number | null;
  fresh: Set<number>;
}) {
  return (
    <>
      {nodes.map((n, i) => {
        const r = radiusOf(n);
        const color = n.kind === "brain" || n.kind === "reference" ? theme.colors.foreground : colorOf(n.projects[0]);
        const superseded = n.flags.includes("superseded");
        const dim = focus !== null && !focus.has(i);
        if (dim && n.kind !== "project") return null;
        const isSel = selected === i;
        const isFresh = fresh.has(i);
        const hub = n.kind === "project";
        const work = n.kind === "work";
        const ring = isSel ? theme.colors.foreground : isFresh ? theme.colors.accent : null;
        const outer = ring ? r + (isSel ? 7 : 6) : r;
        return (
          <View
            key={n.id}
            style={{
              position: "absolute",
              left: n.x - outer,
              top: n.y - outer,
              width: outer * 2,
              height: outer * 2,
              borderRadius: outer,
              alignItems: "center",
              justifyContent: "center",
              borderWidth: ring ? (isSel ? 4 : 3.5) : 0,
              borderColor: ring ?? "transparent",
              opacity: dim ? 0.12 : 1,
            }}
          >
            <View
              style={{
                width: r * 2,
                height: r * 2,
                borderRadius: r,
                backgroundColor: superseded ? theme.colors.surface2 : work ? theme.colors.surface1 : hub ? theme.colors.surface0 : color,
                borderWidth: work || hub || superseded ? (hub ? 5 : 3) : 0,
                borderColor: superseded ? theme.colors.foregroundMuted : color,
                opacity: n.confidence === "inferred" && !hub ? 0.62 : 1,
              }}
            />
          </View>
        );
      })}
    </>
  );
});

/** Labels keep a constant screen size by dividing by the zoom. Only hubs and the selection carry labels. */
function LabelLayer({
  nodes,
  edges,
  theme,
  k,
  selected,
  focus,
}: {
  nodes: GraphNode[];
  edges: GraphEdge[];
  theme: Theme;
  k: number;
  selected: number | null;
  focus: Set<number> | null;
}) {
  const neighbors = useMemo(() => {
    const out = new Set<number>();
    if (selected === null) return out;
    for (const [a, b, kind] of edges) {
      if (kind === "project") continue;
      if (a === selected) out.add(b);
      if (b === selected) out.add(a);
    }
    return out;
  }, [edges, selected]);

  const items: Array<{ i: number; strong: boolean }> = [];
  nodes.forEach((n, i) => {
    if (n.kind === "project") items.push({ i, strong: true });
  });
  if (selected !== null) {
    items.push({ i: selected, strong: true });
    for (const i of neighbors) items.push({ i, strong: false });
  }
  const fs = 12 / k;
  return (
    <>
      {items.map(({ i, strong }) => {
        const n = nodes[i];
        if (!n) return null;
        const hub = n.kind === "project";
        const dim = focus !== null && !focus.has(i) && !hub;
        const r = radiusOf(n);
        const text = hub ? `${n.title} · ${n.degree}` : n.title.length > 56 ? n.title.slice(0, 54) + "…" : n.title;
        return (
          <View
            key={"l" + i}
            style={{
              position: "absolute",
              left: n.x - 160 / k,
              top: n.y + r + 3 / k,
              width: 320 / k,
              alignItems: "center",
              opacity: dim ? 0.3 : 1,
            }}
          >
            <Text
              numberOfLines={2}
              style={{
                fontSize: fs,
                lineHeight: fs * 1.25,
                textAlign: "center",
                color: strong ? theme.colors.foreground : theme.colors.foregroundMuted,
                fontWeight: hub || strong ? "600" : "400",
                backgroundColor: hub ? "transparent" : theme.colors.surface1,
                paddingHorizontal: 4 / k,
                borderRadius: 4 / k,
              }}
            >
              {text}
            </Text>
          </View>
        );
      })}
    </>
  );
}

function Legend({ theme, floating = false, hint }: { theme: Theme; floating?: boolean; hint?: string }) {
  const c = theme.colors;
  const item = (swatch: ReactNode, label: string) => (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
      {swatch}
      <Text style={{ color: c.foregroundMuted, fontSize: 11 }}>{label}</Text>
    </View>
  );
  const dot = (style: object) => <View style={[{ width: 10, height: 10, borderRadius: 5 }, style]} />;
  return (
    <View
      pointerEvents="none"
      style={
        floating
          ? {
              position: "absolute",
              left: 10,
              bottom: 10,
              flexDirection: "row",
              flexWrap: "wrap",
              gap: 10,
              paddingHorizontal: 8,
              paddingVertical: 5,
              borderRadius: 8,
              backgroundColor: c.surface0,
              borderWidth: 1,
              borderColor: c.border,
              maxWidth: "75%",
            }
          : { flexDirection: "row", flexWrap: "wrap", gap: 10, paddingTop: 8 }
      }
    >
      {item(dot({ backgroundColor: c.foregroundMuted }), "Memory (color is project)")}
      {item(dot({ backgroundColor: c.foregroundMuted, opacity: 0.55 }), "Inferred")}
      {item(dot({ borderWidth: 2, borderColor: c.foregroundMuted }), "Work record")}
      {item(dot({ borderWidth: 2, borderColor: c.accent }), "New since last look")}
      {item(<View style={{ width: 14, height: 2, backgroundColor: c.statusWarning }} />, "Replaced by")}
      {hint ? <Text style={{ color: c.foregroundMuted, fontSize: 11 }}>{hint}</Text> : null}
    </View>
  );
}
