import { type PluginScreenProps, useRpc, useSettings } from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { RpcOutput } from "@getpaseo/plugin";
import { host } from "./host";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import {
  graphRpc,
  type AgentTask,
  type HealthCheck,
  type NoteFlag,
  overviewRpc,
  projectFoldersRpc,
  type ProjectSummary,
  searchRpc,
  syncRunNowRpc,
  syncStatusRpc,
} from "../shared/contracts";
import { viewSettings } from "../shared/settings";
import { AgentSheet, type AgentRequest } from "./agent-sheet";
import { GraphView } from "./graph-view";
import { Button, Chip, clock, errorText, levelColor, Muted, projectColor, relativeTime, SectionTitle, StatusDot, tabular, type Theme } from "./kit";
import { NoteSheet } from "./note-sheet";
import { ProposalsCard, ProposalsSheet } from "./proposals";
import { Onboarding, SampleBanner } from "./onboarding";
import { ScheduleEditor } from "./schedule-editor";

// The fourth tile is "Unmatched repos" when the vault has a project registry, else "Memories with no project".
const tileIds = (checks: HealthCheck[]) => ["inbox", "inferred", "orphan", checks.some((x) => x.id === "identity") ? "identity" : "no-project"];

export function MainScreen({ theme, layout, navigation, params }: PluginScreenProps) {
  const c = theme.colors;
  const compact = layout.compact;
  const toast = useToast();
  const queryClient = useQueryClient();

  const getGraph = useRpc(graphRpc);
  const getOverview = useRpc(overviewRpc);
  const getSync = useRpc(syncStatusRpc);
  const runNow = useRpc(syncRunNowRpc);
  const createFolders = useRpc(projectFoldersRpc);
  const search = useRpc(searchRpc);

  const graph = useQuery({ queryKey: ["graph"], queryFn: () => getGraph({}), refetchInterval: 60_000 });
  const overview = useQuery({ queryKey: ["overview"], queryFn: () => getOverview({}), refetchInterval: 60_000 });
  const sync = useQuery({ queryKey: ["sync"], queryFn: () => getSync({}), refetchInterval: (q) => (q.state.data?.running ? 3_000 : 30_000) });

  // ----- "new since last look" -----
  const view = useSettings(viewSettings);
  const viewValues = view.status === "ready" ? (view.values as { lastSeenAt: number; counts: Record<string, number> }) : null;
  const lastSeen = viewValues?.lastSeenAt ?? null;
  const lastCounts = viewValues?.counts ?? {};
  const currentCounts = () => Object.fromEntries((overview.data?.checks ?? []).map((x) => [x.id, x.count]));
  const initialized = useRef(false);
  useEffect(() => {
    // First visit on this device: start counting from now instead of marking everything new.
    if (view.status === "ready" && overview.data && !initialized.current) {
      initialized.current = true;
      if (!lastSeen) void view.save({ lastSeenAt: Date.now(), counts: currentCounts() }, view.revision);
    }
  }, [view, lastSeen, overview.data]);
  const markSeen = () => {
    if (view.status === "ready") void view.save({ lastSeenAt: Date.now(), counts: currentCounts() }, view.revision);
  };

  // ----- graph state -----
  const [project, setProject] = useState<string | null>(params.project ?? null);
  const [flag, setFlag] = useState<NoteFlag | "fresh" | null>((params.flag as NoteFlag | undefined) ?? null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [openNote, setOpenNote] = useState<string | null>(params.note ?? null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [proposalsOpen, setProposalsOpen] = useState(false);
  const [centerRequest, setCenterRequest] = useState<{ index: number; nonce: number } | null>(null);

  const nodes = graph.data?.nodes ?? [];
  const edges = graph.data?.edges ?? [];
  const projects = graph.data?.projects ?? [];
  const projectIndex = useMemo(() => new Map(projects.map((p, i) => [p.id, i])), [projects]);
  const colorOf = useMemo(
    () => (p: string | undefined) => (p && projectIndex.has(p) ? projectColor(theme, projectIndex.get(p)!) : c.foregroundMuted),
    [projectIndex, theme, c.foregroundMuted],
  );
  const idToIndex = useMemo(() => new Map(nodes.map((n, i) => [n.id, i])), [nodes]);

  const fresh = useMemo(() => {
    const s = new Set<number>();
    if (!lastSeen) return s;
    nodes.forEach((n, i) => {
      if (n.modifiedAt > lastSeen) s.add(i);
    });
    return s;
  }, [nodes, lastSeen]);

  const searchQuery = useQuery({
    queryKey: ["search", query.trim()],
    queryFn: () => search({ query: query.trim(), limit: 60 }),
    enabled: query.trim().length >= 2,
  });

  const hits = useMemo(
    () => (query.trim().length >= 2 && searchQuery.data ? new Set(searchQuery.data.hits.map((h) => idToIndex.get(h.id)).filter((x): x is number => x !== undefined)) : null),
    [query, searchQuery.data, idToIndex],
  );
  /** Does a note pass the tile filter and the search (the project filter is applied separately)? */
  const passes = (n: (typeof nodes)[number], i: number) =>
    (flag === "fresh" ? fresh.has(i) : !flag || n.flags.includes(flag)) && (!hits || hits.has(i));

  // Project counts under the tile filter and search, for the chips and the hub labels.
  const projectCounts = useMemo(() => {
    if (!flag && !hits) return null;
    const m = new Map<string, number>();
    nodes.forEach((n, i) => {
      if (n.kind === "project" || !passes(n, i)) return;
      for (const p of n.projects) m.set(p, (m.get(p) ?? 0) + 1);
    });
    return m;
  }, [nodes, flag, fresh, hits]); // eslint-disable-line react-hooks/exhaustive-deps

  const focus = useMemo(() => {
    if (!project && !flag && !hits) return null;
    const s = new Set<number>();
    nodes.forEach((n, i) => {
      if (project && !(n.projects.includes(project) || n.id === "project:" + project)) return;
      if (n.kind === "project" ? projectCounts !== null && !projectCounts.get(n.title) && n.title !== project : !passes(n, i)) return;
      s.add(i);
    });
    return s;
  }, [nodes, project, flag, fresh, hits, projectCounts]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tile counts inside the selected project.
  const projectFlagCounts = useMemo(() => {
    if (!project) return null;
    const m = new Map<string, number>();
    for (const n of nodes) {
      if (n.kind === "project" || !n.projects.includes(project)) continue;
      for (const f of n.flags) m.set(f, (m.get(f) ?? 0) + 1);
    }
    return m;
  }, [nodes, project]);
  const focusNotes = focus ? [...focus].filter((i) => nodes[i]?.kind !== "project").length : 0;

  const selectNode = (i: number | null) => setSelected(i);
  const openById = (id: string) => {
    const i = idToIndex.get(id);
    if (i !== undefined) {
      setSelected(i);
      setCenterRequest({ index: i, nonce: Date.now() });
    }
    setOpenNote(id.startsWith("project:") ? null : id);
  };

  // ----- actions -----
  const [agentRequest, setAgentRequest] = useState<AgentRequest | null>(null);
  const ask = (task: AgentTask) => setAgentRequest({ task });
  const runMutation = useMutation({
    mutationFn: () => runNow({}),
    onSuccess: (r) => {
      if (r.ok) toast.show(r.message, { variant: "success" });
      else toast.error(r.message);
      setTimeout(() => void queryClient.invalidateQueries({ queryKey: ["sync"] }), 1500);
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const foldersMutation = useMutation({
    mutationFn: () => createFolders({}),
    onSuccess: (r) => {
      if (r.ok) toast.show(r.message, { variant: "success" });
      else toast.error(r.message);
      void queryClient.invalidateQueries({ queryKey: ["overview"] });
    },
    onError: (e) => toast.error(errorText(e)),
  });

  // Reload: read the vault again on the daemon (no cache), then refresh health and sync, and say what changed.
  const [reloading, setReloading] = useState(false);
  const refresh = async () => {
    if (reloading) return;
    setReloading(true);
    const before = graph.data?.nodes.filter((n) => n.kind !== "project").length ?? null;
    try {
      const next = await queryClient.fetchQuery({ queryKey: ["graph"], queryFn: () => getGraph({ refresh: true }), staleTime: 0 });
      await Promise.all([
        queryClient.refetchQueries({ queryKey: ["overview"] }),
        queryClient.refetchQueries({ queryKey: ["sync"] }),
      ]);
      const after = next.nodes.filter((n) => n.kind !== "project").length;
      const diff = before === null ? 0 : after - before;
      toast.show(diff ? `Reloaded: ${after} notes (${diff > 0 ? "+" : ""}${diff})` : `Reloaded: ${after} notes, no new notes`, { variant: "success" });
    } catch (e) {
      toast.error(`Reload failed: ${errorText(e)}`);
    } finally {
      setReloading(false);
    }
  };

  // ----- loading and setup states -----
  const firstError = graph.error ?? overview.error;
  if (firstError && !graph.data && /No memory vault found/.test(errorText(firstError))) {
    return <Onboarding theme={theme} compact={compact} problem={errorText(firstError)} />;
  }
  if (firstError && !graph.data) {
    return (
      <Centered theme={theme}>
        <Icon name="BrainCircuit" size={28} color={c.foregroundMuted} />
        <Text style={{ color: c.foreground, fontSize: 15, fontWeight: "600" }}>The memory vault is not reachable</Text>
        <Muted theme={theme} size={13}>
          {errorText(firstError)}
        </Muted>
        <Button theme={theme} label="Try again" icon="RefreshCw" onPress={() => void refresh()} />
      </Centered>
    );
  }
  if (!graph.data || !overview.data) {
    return (
      <Centered theme={theme}>
        <ActivityIndicator color={c.foregroundMuted} />
        <Muted theme={theme} size={13}>
          Reading the memory vault…
        </Muted>
      </Centered>
    );
  }

  const checks = overview.data.checks;
  const byId = new Map(checks.map((x) => [x.id, x]));
  const routing = byId.get("routing");
  const vaultName = graph.data.vaultPath.split("/").filter(Boolean).pop() ?? "";
  const otherChecks = checks.filter((x) => !tileIds(checks).includes(x.id) && x.id !== "routing" && x.id !== "refused" && x.count > 0);
  const graphHeight = compact ? 440 : 680;
  const selectedNode = selected !== null ? nodes[selected] : undefined;
  const searching = query.trim().length >= 2;

  const tileAction = (check: HealthCheck) => {
    switch (check.action) {
      case "process-inbox":
        return ask("process-inbox");
      case "review-inferred":
        return ask("review-inferred");
      case "link-orphans":
        return ask("link-orphans");
      case "set-projects":
        return ask("set-projects");
      case "fix-identity":
      case "open-settings":
        return host.openSettings("projects");
      case "create-project-folders":
        return foldersMutation.mutate();
      default:
        return undefined;
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.surface0 }} contentContainerStyle={{ padding: compact ? 16 : 24, gap: compact ? 16 : 20, maxWidth: 1600, width: "100%", alignSelf: "center" }}>
      {/\/sample-vault$/.test(graph.data.vaultPath) ? <SampleBanner theme={theme} onOpenSettings={() => host.openSettings("general")} /> : null}
      <SyncStrip
        theme={theme}
        compact={compact}
        sync={sync.data}
        syncError={sync.error ? errorText(sync.error) : null}
        freshCount={fresh.size}
        refused={byId.get("refused")?.count ?? 0}
        onRun={() => runMutation.mutate()}
        running={runMutation.isPending || !!sync.data?.running}
        onSchedule={() => setScheduleOpen(true)}
        onShowFresh={() => setFlag(flag === "fresh" ? null : "fresh")}
        freshActive={flag === "fresh"}
        onMarkSeen={markSeen}
        onRefresh={() => void refresh()}
        reloading={reloading}
      />

      <ProposalsCard theme={theme} onReview={() => setProposalsOpen(true)} />

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {tileIds(checks).map((id) => {
          const check = byId.get(id);
          if (!check) return null;
          const needsFolders = id === "inbox" && !!routing && routing.count > 0;
          const delta = lastSeen && lastCounts[id] !== undefined ? check.count - lastCounts[id]! : 0;
          return (
            <HealthTile
              key={id}
              theme={theme}
              check={{
                ...(needsFolders ? { ...check, hint: routing!.hint, level: "warn" as const, action: "create-project-folders" as const } : check),
                ...(projectFlagCounts && check.flag ? { count: projectFlagCounts.get(check.flag) ?? 0 } : {}),
              }}
              scope={projectFlagCounts && check.flag ? project : null}
              delta={projectFlagCounts ? 0 : delta}
              compact={compact}
              width={compact ? "100%" : "23.5%"}
              active={check.flag !== null && flag === check.flag}
              onPress={check.flag ? () => setFlag(flag === check.flag ? null : check.flag) : undefined}
              onAction={needsFolders ? () => foldersMutation.mutate() : check.action ? () => tileAction(check) : undefined}
              actionLabel={needsFolders ? "Add project folders" : ACTION_LABEL[check.action ?? ""]}
              busy={needsFolders ? foldersMutation.isPending : false}
            />
          );
        })}
      </View>
      {otherChecks.length ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16 }}>
          {otherChecks.map((x) => (
            <Pressable
              key={x.id}
              accessibilityRole="button"
              accessibilityLabel={x.flag === null ? x.label : `${x.label}: ${x.count}`}
              disabled={!x.flag && x.action !== "open-general-settings"}
              onPress={() => {
                if (x.action === "open-general-settings") host.openSettings("general");
                else if (x.flag) setFlag(flag === x.flag ? null : x.flag);
              }}
              style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1, maxWidth: "100%" }}
            >
              <StatusDot color={levelColor(theme, x.level)} />
              <Text style={[{ color: c.foreground, fontSize: 12 }, tabular]}>{x.flag === null ? x.label : `${x.label}: ${x.count}`}</Text>
              {x.details[0] ? (
                <View style={{ flexShrink: 1 }}>
                  <Muted theme={theme} lines={1}>
                    · {x.details[0]}
                  </Muted>
                </View>
              ) : null}
            </Pressable>
          ))}
        </View>
      ) : null}

      <View style={{ flexDirection: compact ? "column" : "row", gap: 16, alignItems: "flex-start" }}>
        <View style={{ flex: compact ? undefined : 3, width: compact ? "100%" : undefined, gap: 10, minWidth: 0 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
            <SearchBox theme={theme} value={query} onChange={setQuery} busy={searchQuery.isFetching} />
            <Chip theme={theme} label="All projects" selected={!project} onPress={() => setProject(null)} />
            {!compact ? <Button theme={theme} compact variant="quiet" label="Full screen" icon="Expand" onPress={() => host.openScreen("graph")} /> : null}
            {projects
              .map((p, i) => ({ p, i, count: projectCounts ? projectCounts.get(p.id) ?? 0 : p.notes }))
              .filter((x) => x.count > 0 || project === x.p.id)
              .slice(0, compact ? 5 : 9)
              .map(({ p, i, count }) => (
                <Chip key={p.id} theme={theme} label={p.id} count={count} dot={projectColor(theme, i)} selected={project === p.id} onPress={() => setProject(project === p.id ? null : p.id)} />
              ))}
          </View>
          {flag ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Muted theme={theme} size={13}>
                Showing {FLAG_LABEL[flag]}
                {project ? ` in ${project}` : ""}: {focusNotes} {focusNotes === 1 ? "note" : "notes"}
              </Muted>
              <Button theme={theme} compact variant="quiet" label="Show all" icon="X" onPress={() => setFlag(null)} />
            </View>
          ) : null}
          <View>
            <GraphView
              theme={theme}
              nodes={nodes}
              edges={edges}
              colorOf={colorOf}
              focus={focus}
              selected={selected}
              fresh={fresh}
              onSelect={selectNode}
              onOpen={(i) => nodes[i] && openById(nodes[i]!.id)}
              centerRequest={centerRequest}
              hubCounts={projectCounts}
              height={graphHeight}
              compact={compact}
            />
            {selectedNode ? (
              <SelectedCard
                theme={theme}
                title={selectedNode.title}
                sub={selectedNode.kind === "project" ? `Project · ${selectedNode.degree} notes` : `${selectedNode.projects.join(", ") || "no project"} · ${selectedNode.confidence !== "unknown" ? selectedNode.confidence + " · " : ""}${selectedNode.degree} ${selectedNode.degree === 1 ? "link" : "links"}`}
                color={colorOf(selectedNode.projects[0])}
                onOpen={
                  selectedNode.kind === "project"
                    ? () => {
                        setProject(selectedNode.title);
                        setSelected(null);
                      }
                    : () => setOpenNote(selectedNode.id)
                }
                openLabel={selectedNode.kind === "project" ? "Show this project" : "Open note"}
                onClose={() => setSelected(null)}
              />
            ) : null}
          </View>
        </View>

        <View style={{ flex: compact ? undefined : 1, width: compact ? "100%" : undefined, minWidth: compact ? undefined : 280, gap: 16 }}>
          {searching ? (
            <SearchResults theme={theme} loading={searchQuery.isLoading} hits={searchQuery.data?.hits ?? []} onOpen={openById} query={query.trim()} />
          ) : (
            <>
              <ActivityPanel theme={theme} projects={projects} activity={overview.data.activity} />
              <CallersPanel theme={theme} callers={overview.data.topCallers} />
              <MaintenancePanel theme={theme} busy={false} onAudit={() => ask("vault-audit")} totals={overview.data.totals} />
            </>
          )}
        </View>
      </View>

      <NoteSheet
        theme={theme}
        noteId={openNote}
        vaultName={vaultName}
        colorOf={(p) => colorOf(p)}
        onClose={() => setOpenNote(null)}
        onOpenNote={openById}
        onCorrect={(noteId) => {
          setOpenNote(null);
          setAgentRequest({ task: "correct-note", noteId });
        }}
      />

      <ProposalsSheet theme={theme} open={proposalsOpen} onClose={() => setProposalsOpen(false)} />

      <AgentSheet
        theme={theme}
        request={agentRequest}
        onClose={() => setAgentRequest(null)}
        onStarted={(agentId) => {
          setAgentRequest(null);
          navigation?.openAgent({ agentId });
        }}
      />

      <Modal title="Sync schedule" icon={<Icon name="CalendarClock" size={18} color={c.foreground} />} open={scheduleOpen} onOpenChange={setScheduleOpen}>
        <Modal.Content>
          {sync.data ? (
            <ScheduleEditor
              theme={theme}
              initialTimes={sync.data.times}
              initialEnabled={sync.data.loaded}
              scheduler={sync.data.scheduler}
              disabledReason={sync.data.problem}
              onSaved={() => setScheduleOpen(false)}
            />
          ) : (
            <ActivityIndicator color={c.foregroundMuted} />
          )}
        </Modal.Content>
      </Modal>
    </ScrollView>
  );
}

const ACTION_LABEL: Record<string, string> = {
  "fix-identity": "Add to project list",
  "create-project-folders": "Add project folders",
  "process-inbox": "File with an agent",
  "review-inferred": "Check with an agent",
  "link-orphans": "Connect with an agent",
  "set-projects": "Fix with an agent",
  "open-general-settings": "Open settings",
};

const FLAG_LABEL: Record<string, string> = {
  inbox: "inbox work records",
  inferred: "inferred facts",
  orphan: "memories with no links",
  "no-project": "memories with no project",
  superseded: "replaced memories",
  fresh: "new since last look",
};

function Centered({ theme, children }: { theme: Theme; children: ReactNode }) {
  return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24, backgroundColor: theme.colors.surface0 }}>{children}</View>;
}

// ---------- Sync strip ----------

type SyncData = RpcOutput<typeof syncStatusRpc>;

function nextRun(times: Array<{ hour: number; minute: number }>): string | null {
  if (!times.length) return null;
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  const next = times.find((t) => t.hour * 60 + t.minute > mins) ?? times[0]!;
  const tomorrow = next.hour * 60 + next.minute <= mins;
  return `${tomorrow ? "tomorrow " : ""}${clock(next.hour, next.minute)}`;
}

function SyncStrip({
  theme,
  compact,
  sync,
  syncError,
  freshCount,
  refused,
  freshActive,
  running,
  onRun,
  onSchedule,
  onShowFresh,
  onMarkSeen,
  onRefresh,
  reloading,
}: {
  theme: Theme;
  compact: boolean;
  sync: SyncData | undefined;
  syncError: string | null;
  freshCount: number;
  refused: number;
  freshActive: boolean;
  running: boolean;
  onRun(): void;
  onSchedule(): void;
  onShowFresh(): void;
  onMarkSeen(): void;
  onRefresh(): void;
  reloading: boolean;
}) {
  const c = theme.colors;
  const last = sync?.runs[0];
  const status = syncError
    ? { color: c.statusDanger, text: syncError }
    : !sync
      ? { color: c.foregroundMuted, text: "Reading sync state…" }
      : sync.running
        ? { color: c.accent, text: "Sync is running now" }
        : sync.problem
          ? { color: c.statusWarning, text: sync.problem }
          : !last
            ? { color: c.foregroundMuted, text: "No sync has run yet" }
            : last.ok
              ? { color: c.statusSuccess, text: `Last sync ${relativeTime(last.startedAt)}: ${last.summary}` }
              : { color: c.statusDanger, text: `Last sync failed ${relativeTime(last.startedAt)}: ${last.summary}` };
  const next = sync && sync.loaded ? nextRun(sync.times) : null;
  const facts: string[] = [];
  if (sync) {
    facts.push(next ? `Next run ${next}` : sync.installed ? "Schedule is off" : "No schedule");
    if (sync.git.uncommitted) facts.push(`${sync.git.uncommitted} changes not saved to git`);
    if (sync.git.unpushed) facts.push(`${sync.git.unpushed} commits not pushed`);
    const pushed = sync.runs.find((r) => r.commit)?.commit;
    if (pushed) facts.push(`Pushed ${pushed}`);
    if (sync.git.lastCommitAt) facts.push(`Backup ${relativeTime(sync.git.lastCommitAt)}`);
  }
  if (refused) facts.push(`${refused} ${refused === 1 ? "write" : "writes"} refused by om (30 days)`);
  return (
    <View
      style={{
        flexDirection: compact ? "column" : "row",
        alignItems: compact ? "stretch" : "center",
        gap: 12,
        padding: 14,
        borderRadius: 12,
        backgroundColor: c.surface1,
        borderWidth: 1,
        borderColor: c.border,
      }}
    >
      <View style={{ flex: 1, gap: 4, minWidth: 0 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <StatusDot color={status.color} size={10} />
          <Text style={{ color: c.foreground, fontSize: 14, fontWeight: "600", flexShrink: 1 }} numberOfLines={2}>
            {status.text}
          </Text>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 14, rowGap: 2, paddingLeft: 18 }}>
          {facts.map((f) => (
            <Text key={f} style={[{ color: f.includes("refused") ? c.statusWarning : c.foregroundMuted, fontSize: 12 }, tabular]} numberOfLines={1}>
              {f}
            </Text>
          ))}
        </View>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        {freshCount > 0 ? (
          <>
            <Chip theme={theme} label="New since last look" count={freshCount} dot={c.accent} selected={freshActive} onPress={onShowFresh} />
            <Button theme={theme} compact variant="quiet" label="Mark seen" icon="CheckCheck" onPress={onMarkSeen} />
          </>
        ) : null}
        <Button theme={theme} compact variant="quiet" label={reloading ? "Reloading" : "Reload"} icon="RefreshCw" busy={reloading} onPress={onRefresh} />
        <Button theme={theme} compact label="Schedule" icon="CalendarClock" onPress={onSchedule} />
        {sync && !sync.scriptExists ? (
          <Button theme={theme} compact variant="primary" label="Set up sync" icon="Settings" onPress={() => host.openSettings("sync")} />
        ) : (
          <Button theme={theme} compact variant="primary" label={running ? "Syncing" : "Run sync now"} icon="UploadCloud" busy={running} onPress={onRun} />
        )}
      </View>
    </View>
  );
}

// ---------- Health tiles ----------

function HealthTile({
  theme,
  check,
  width,
  active,
  onPress,
  onAction,
  actionLabel,
  busy,
  delta,
  compact,
  scope,
}: {
  theme: Theme;
  check: HealthCheck;
  width: `${number}%`;
  active: boolean;
  onPress?(): void;
  onAction?(): void;
  actionLabel?: string;
  busy: boolean;
  delta: number;
  compact: boolean;
  /** Project the count is limited to, if any. */
  scope: string | null;
}) {
  const c = theme.colors;
  const tone = levelColor(theme, check.level);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={`${check.label}: ${check.count}. ${check.hint}${onPress ? " Press to show these notes in the graph." : ""}`}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => ({
        width,
        flexGrow: 1,
        minWidth: 150,
        gap: 6,
        padding: 12,
        borderRadius: 12,
        backgroundColor: c.surface1,
        borderWidth: active ? 2 : 1,
        borderColor: active ? c.foreground : c.border,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <StatusDot color={tone} />
        <Text style={{ color: c.foreground, fontSize: 13, fontWeight: "600", flex: 1 }} numberOfLines={1}>
          {check.label}
        </Text>
        {onPress ? <Icon name={active ? "X" : "Eye"} size={14} color={active ? c.foreground : c.foregroundMuted} /> : null}
      </View>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <Text style={[{ color: c.foreground, fontSize: 26, fontWeight: "700", lineHeight: 30 }, tabular]}>{check.count}</Text>
        {scope ? <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>in {scope}</Text> : null}
        {delta !== 0 ? (
          <Text style={[{ color: delta > 0 ? c.statusWarning : c.foregroundMuted, fontSize: 12 }, tabular]}>
            {delta > 0 ? `up ${delta}` : `down ${-delta}`} since last look
          </Text>
        ) : null}
      </View>
      <Muted theme={theme} lines={2}>
        {check.hint}
      </Muted>
      {check.details.length ? (
        <Text style={{ color: c.foreground, fontSize: 12 }} numberOfLines={2}>
          {check.details.slice(0, 4).join(", ")}
        </Text>
      ) : null}
      {onAction ? (
        <View style={{ flexDirection: "row", marginTop: 2 }}>
          <Button
            theme={theme}
            compact
            block={compact}
            variant={check.action === "create-project-folders" ? "primary" : "secondary"}
            label={actionLabel ?? "Fix"}
            icon={check.action === "fix-identity" ? "ListPlus" : check.action === "create-project-folders" ? "FolderPlus" : "Bot"}
            busy={busy}
            onPress={onAction}
          />
        </View>
      ) : null}
    </Pressable>
  );
}

// ---------- Selected node card ----------

function SelectedCard({
  theme,
  title,
  sub,
  color,
  onOpen,
  openLabel,
  onClose,
}: {
  theme: Theme;
  title: string;
  sub: string;
  color: string;
  onOpen(): void;
  openLabel: string;
  onClose(): void;
}) {
  const c = theme.colors;
  return (
    <View
      style={{
        position: "absolute",
        left: 10,
        right: 56,
        top: 10,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        padding: 10,
        borderRadius: 10,
        backgroundColor: c.surface0,
        borderWidth: 1,
        borderColor: c.border,
        shadowColor: "#000",
        shadowOpacity: 0.18,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 4 },
      }}
    >
      <StatusDot color={color} size={10} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: c.foreground, fontSize: 13, fontWeight: "600" }} numberOfLines={1}>
          {title}
        </Text>
        <Muted theme={theme} lines={1}>
          {sub}
        </Muted>
      </View>
      <Button theme={theme} compact variant="primary" label={openLabel} onPress={onOpen} />
      <Pressable accessibilityRole="button" accessibilityLabel="Clear selection" onPress={onClose} style={{ padding: 6 }}>
        <Icon name="X" size={14} color={c.foregroundMuted} />
      </Pressable>
    </View>
  );
}

// ---------- Search ----------

function SearchBox({ theme, value, onChange, busy }: { theme: Theme; value: string; onChange(v: string): void; busy: boolean }) {
  const c = theme.colors;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 30, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface1, minWidth: 220, flexGrow: 1, maxWidth: 360 }}>
      <Icon name="Search" size={14} color={c.foregroundMuted} />
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder="Search memories and work records"
        placeholderTextColor={c.foregroundMuted}
        accessibilityLabel="Search memories and work records"
        style={{ flex: 1, color: c.foreground, fontSize: 13, paddingVertical: 0 }}
      />
      {busy ? <ActivityIndicator size="small" color={c.foregroundMuted} /> : null}
      {value ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => onChange("")}>
          <Icon name="X" size={14} color={c.foregroundMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

function SearchResults({
  theme,
  loading,
  hits,
  onOpen,
  query,
}: {
  theme: Theme;
  loading: boolean;
  hits: Array<{ id: string; title: string; snippet: string }>;
  onOpen(id: string): void;
  query: string;
}) {
  const c = theme.colors;
  return (
    <View style={{ gap: 8 }}>
      <SectionTitle theme={theme}>{loading ? "Searching…" : `${hits.length} results for “${query}”`}</SectionTitle>
      {!loading && hits.length === 0 ? <Muted theme={theme}>No note has all of these words. Try fewer words.</Muted> : null}
      {hits.map((h) => (
        <Pressable
          key={h.id}
          accessibilityRole="button"
          onPress={() => onOpen(h.id)}
          style={({ pressed }) => ({ gap: 3, padding: 10, borderRadius: 8, backgroundColor: pressed ? c.surface2 : c.surface1, borderWidth: 1, borderColor: c.border })}
        >
          <Text style={{ color: c.foreground, fontSize: 13, fontWeight: "600" }} numberOfLines={2}>
            {h.title}
          </Text>
          {h.snippet ? (
            <Muted theme={theme} lines={2}>
              {h.snippet}
            </Muted>
          ) : null}
        </Pressable>
      ))}
    </View>
  );
}

// ---------- Activity ----------

function shortDay(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function ActivityPanel({ theme, projects, activity }: { theme: Theme; projects: ProjectSummary[]; activity: Array<{ day: string; recall: number; search: number; remember: number; recordWork: number }> }) {
  const c = theme.colors;
  const rows = projects
    .map((p, i) => ({ p, i, total: p.activity.reduce((a, b) => a + b, 0) }))
    .filter((r) => r.total > 0)
    .sort((a, b) => b.total - a.total)
    .slice(0, 6);
  const max = Math.max(1, ...rows.flatMap((r) => r.p.activity));
  const last14 = activity.slice(-14);
  const reads = last14.reduce((a, d) => a + d.recall + d.search, 0);
  const writes = last14.reduce((a, d) => a + d.remember + d.recordWork, 0);
  return (
    <View style={{ gap: 10 }}>
      <SectionTitle theme={theme}>Agent activity, 14 days</SectionTitle>
      <Muted theme={theme}>
        {reads} reads (recall, search) and {writes} writes (remember, record work). One column per day, newest on the right.
      </Muted>
      {rows.length === 0 ? <Muted theme={theme}>No om calls in the last 14 days.</Muted> : null}
      {rows.length ? (
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <Text style={[{ color: c.foregroundMuted, fontSize: 11 }, tabular]}>{shortDay(13)}</Text>
          <Text style={[{ color: c.foregroundMuted, fontSize: 11 }, tabular]}>{shortDay(7)}</Text>
          <Text style={{ color: c.foregroundMuted, fontSize: 11 }}>Today</Text>
        </View>
      ) : null}
      {rows.map(({ p, i, total }) => (
        <View key={p.id} style={{ gap: 4 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Text style={{ color: c.foreground, fontSize: 12 }}>{p.id}</Text>
            <Text style={[{ color: c.foregroundMuted, fontSize: 12 }, tabular]}>{total}</Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 2, height: 26 }} accessible accessibilityLabel={`${p.id}: ${p.activity.join(", ")} calls per day`}>
            {p.activity.map((v, d) => (
              <View
                key={d}
                style={{
                  flex: 1,
                  height: v ? Math.max(3, (v / max) * 26) : 1,
                  borderRadius: 2,
                  backgroundColor: v ? projectColor(theme, i) : c.border,
                }}
              />
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

function CallersPanel({ theme, callers }: { theme: Theme; callers: Array<{ caller: string; calls: number; known: boolean }> }) {
  const c = theme.colors;
  if (!callers.length) return null;
  return (
    <View style={{ gap: 6 }}>
      <SectionTitle theme={theme}>Who called om, 30 days</SectionTitle>
      {callers.map((x) => (
        <View key={x.caller} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <StatusDot color={x.known ? c.statusSuccess : c.statusWarning} size={6} />
          <Text style={{ color: c.foreground, fontSize: 12, flex: 1 }} numberOfLines={1}>
            {x.caller}
            {x.known ? "" : " (not in project list)"}
          </Text>
          <Text style={[{ color: c.foregroundMuted, fontSize: 12 }, tabular]}>{x.calls}</Text>
        </View>
      ))}
    </View>
  );
}

function MaintenancePanel({ theme, busy, onAudit, totals }: { theme: Theme; busy: boolean; onAudit(): void; totals: { memories: number; work: number; links: number; projects: number; omCalls: number } }) {
  return (
    <View style={{ gap: 8 }}>
      <SectionTitle theme={theme}>Vault</SectionTitle>
      <Text style={[{ color: theme.colors.foreground, fontSize: 12, lineHeight: 18 }, tabular]}>
        {totals.memories} memories · {totals.work} work records · {totals.links} links · {totals.projects} projects · {totals.omCalls} om calls logged
      </Text>
      <View style={{ flexDirection: "row" }}>
        <Button theme={theme} compact variant="quiet" label="Run a vault audit" icon="Bot" busy={busy} onPress={onAudit} />
      </View>
    </View>
  );
}
