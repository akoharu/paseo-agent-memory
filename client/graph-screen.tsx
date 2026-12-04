import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, useWindowDimensions, View } from "react-native";
import { graphRpc, type NoteFlag, searchRpc } from "../shared/contracts";
import { AgentSheet, type AgentRequest } from "./agent-sheet";
import { GraphView } from "./graph-view";
import { Button, Chip, errorText, Muted, projectColor, StatusDot } from "./kit";
import { NoteSheet } from "./note-sheet";
import { Onboarding } from "./onboarding";

const FLAGS: Array<{ id: NoteFlag; label: string }> = [
  { id: "inferred", label: "Inferred" },
  { id: "orphan", label: "No links" },
  { id: "superseded", label: "Replaced" },
  { id: "inbox", label: "Inbox" },
];

/** The graph on its own page, as large as the window allows. */
export function GraphScreen({ theme, layout, navigation }: PluginScreenProps) {
  const c = theme.colors;
  const { height: windowHeight } = useWindowDimensions();
  const getGraph = useRpc(graphRpc);
  const search = useRpc(searchRpc);
  const graph = useQuery({ queryKey: ["graph"], queryFn: () => getGraph({}), refetchInterval: 60_000 });
  const [project, setProject] = useState<string | null>(null);
  const [flag, setFlag] = useState<NoteFlag | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [openNote, setOpenNote] = useState<string | null>(null);
  const [centerRequest, setCenterRequest] = useState<{ index: number; nonce: number } | null>(null);
  const [agentRequest, setAgentRequest] = useState<AgentRequest | null>(null);

  const nodes = graph.data?.nodes ?? [];
  const edges = graph.data?.edges ?? [];
  const projects = graph.data?.projects ?? [];
  const projectIndex = useMemo(() => new Map(projects.map((p, i) => [p.id, i])), [projects]);
  const colorOf = useMemo(
    () => (p: string | undefined) => (p && projectIndex.has(p) ? projectColor(theme, projectIndex.get(p)!) : c.foregroundMuted),
    [projectIndex, theme, c.foregroundMuted],
  );
  const idToIndex = useMemo(() => new Map(nodes.map((n, i) => [n.id, i])), [nodes]);
  const hits = useQuery({ queryKey: ["search", query.trim()], queryFn: () => search({ query: query.trim(), limit: 80 }), enabled: query.trim().length >= 2 });

  const focus = useMemo(() => {
    const hitSet = query.trim().length >= 2 && hits.data ? new Set(hits.data.hits.map((h) => idToIndex.get(h.id)).filter((x): x is number => x !== undefined)) : null;
    if (!project && !flag && !hitSet) return null;
    const s = new Set<number>();
    nodes.forEach((n, i) => {
      if (project && !(n.projects.includes(project) || n.id === "project:" + project)) return;
      if (flag && !n.flags.includes(flag)) return;
      if (hitSet && !hitSet.has(i)) return;
      s.add(i);
    });
    return s;
  }, [nodes, project, flag, query, hits.data, idToIndex]);

  const empty = useMemo(() => new Set<number>(), []);
  const projectCounts = useMemo(() => {
    const hitSet = query.trim().length >= 2 && hits.data ? new Set(hits.data.hits.map((h) => h.id)) : null;
    if (!flag && !hitSet) return null;
    const m = new Map<string, number>();
    for (const n of nodes) {
      if (n.kind === "project" || (flag && !n.flags.includes(flag)) || (hitSet && !hitSet.has(n.id))) continue;
      for (const p of n.projects) m.set(p, (m.get(p) ?? 0) + 1);
    }
    return m;
  }, [nodes, flag, query, hits.data]);

  if (graph.error && !graph.data && /No memory vault found/.test(errorText(graph.error))) {
    return <Onboarding theme={theme} compact={layout.compact} problem={errorText(graph.error)} />;
  }
  if (graph.error && !graph.data) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12, backgroundColor: c.surface0 }}>
        <Muted theme={theme} size={13}>
          {errorText(graph.error)}
        </Muted>
        <Button theme={theme} label="Try again" icon="RefreshCw" onPress={() => void graph.refetch()} />
      </View>
    );
  }
  if (!graph.data) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: c.surface0 }}>
        <ActivityIndicator color={c.foregroundMuted} />
      </View>
    );
  }

  const pad = layout.compact ? 12 : 16;
  const sel = selected !== null ? nodes[selected] : undefined;
  const firstHit = hits.data?.hits[0];

  return (
    <View style={{ flex: 1, padding: pad, gap: 10, backgroundColor: c.surface0 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 30, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface1, minWidth: 220, maxWidth: 340, flexGrow: 1 }}>
          <Icon name="Search" size={14} color={c.foregroundMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search, then press Enter to fly to the best match"
            placeholderTextColor={c.foregroundMuted}
            accessibilityLabel="Search notes in the graph"
            onSubmitEditing={() => {
              const i = firstHit ? idToIndex.get(firstHit.id) : undefined;
              if (i !== undefined) {
                setSelected(i);
                setCenterRequest({ index: i, nonce: Date.now() });
              }
            }}
            style={{ flex: 1, color: c.foreground, fontSize: 13, paddingVertical: 0 }}
          />
          {query ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setQuery("")}>
              <Icon name="X" size={14} color={c.foregroundMuted} />
            </Pressable>
          ) : null}
        </View>
        {FLAGS.map((f) => (
          <Chip key={f.id} theme={theme} label={f.label} selected={flag === f.id} onPress={() => setFlag(flag === f.id ? null : f.id)} />
        ))}
        <View style={{ width: 1, height: 20, backgroundColor: c.border, marginHorizontal: 4 }} />
        {projects
          .map((p, i) => ({ p, i, count: projectCounts ? projectCounts.get(p.id) ?? 0 : p.notes }))
          .filter((x) => x.count > 0 || project === x.p.id)
          .slice(0, layout.compact ? 4 : 10)
          .map(({ p, i, count }) => (
            <Chip key={p.id} theme={theme} label={p.id} count={count} dot={projectColor(theme, i)} selected={project === p.id} onPress={() => setProject(project === p.id ? null : p.id)} />
          ))}
      </View>
      <View>
        <GraphView
          theme={theme}
          nodes={nodes}
          edges={edges}
          colorOf={colorOf}
          focus={focus}
          selected={selected}
          fresh={empty}
          onSelect={setSelected}
          onOpen={(i) => nodes[i] && !nodes[i]!.id.startsWith("project:") && setOpenNote(nodes[i]!.id)}
          centerRequest={centerRequest}
          hubCounts={projectCounts}
          height={Math.max(360, windowHeight - (layout.compact ? 200 : 170))}
          compact={layout.compact}
        />
        {sel ? (
          <View
            style={{
              position: "absolute",
              left: 10,
              top: 10,
              maxWidth: 520,
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              padding: 10,
              borderRadius: 10,
              backgroundColor: c.surface0,
              borderWidth: 1,
              borderColor: c.border,
            }}
          >
            <StatusDot color={colorOf(sel.projects[0])} size={10} />
            <View style={{ flexShrink: 1 }}>
              <Text style={{ color: c.foreground, fontSize: 13, fontWeight: "600" }} numberOfLines={2}>
                {sel.title}
              </Text>
              <Muted theme={theme} lines={1}>
                {sel.kind === "project" ? `Project · ${sel.degree} notes` : `${sel.projects.join(", ") || "no project"} · ${sel.degree} ${sel.degree === 1 ? "link" : "links"}`}
              </Muted>
            </View>
            {sel.kind === "project" ? (
              <Button theme={theme} compact label="Show this project" onPress={() => setProject(sel.title)} />
            ) : (
              <Button theme={theme} compact variant="primary" label="Open note" onPress={() => setOpenNote(sel.id)} />
            )}
          </View>
        ) : null}
      </View>
      <NoteSheet
        theme={theme}
        noteId={openNote}
        vaultName={graph.data.vaultPath.split("/").filter(Boolean).pop() ?? ""}
        colorOf={(p) => colorOf(p)}
        onClose={() => setOpenNote(null)}
        onOpenNote={(id) => {
          const i = idToIndex.get(id);
          if (i !== undefined) {
            setSelected(i);
            setCenterRequest({ index: i, nonce: Date.now() });
          }
          setOpenNote(id);
        }}
        onCorrect={(noteId) => {
          setOpenNote(null);
          setAgentRequest({ task: "correct-note", noteId });
        }}
      />
      <AgentSheet
        theme={theme}
        request={agentRequest}
        onClose={() => setAgentRequest(null)}
        onStarted={(agentId) => {
          setAgentRequest(null);
          navigation?.openAgent({ agentId });
        }}
      />
    </View>
  );
}
