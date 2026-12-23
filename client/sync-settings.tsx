import { type PluginSurfaceProps, useRpc, useSettings } from "@getpaseo/plugin/client";
import { copyText, Icon, SettingsCard, SettingsRow, SettingsSection, SettingsSwitch, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Switch, Text, View } from "react-native";
import {
  githubCreateRepoRpc,
  githubReposRpc,
  githubStatusRpc,
  githubTestRpc,
  syncApplyRpc,
  syncJobToggleRpc,
  syncRunNowRpc,
  syncStatusRpc,
  type SyncTime,
} from "../shared/contracts";
import { branchProblem, sharedDirsProblem, type SyncDevices } from "../shared/devices";
import { type MemorySettings, memorySettings } from "../shared/settings";
import { Button, Chip, errorText, Muted, relativeTime, StatusDot, tabular, type Theme } from "./kit";
import { ScheduleEditor, scheduleHint, sortTimes, TimesPicker } from "./schedule-editor";
import { DraftSave, RunRow } from "./settings-screen";

/**
 * Settings > Sync. Two modes:
 * - Plugin sync: the plugin writes its own script and its launchd job or crontab block, and pushes to a GitHub repo
 *   with a gh account you pick. Runs while Paseo is closed.
 * - Your own script: a launchd job that runs a script you wrote. You point the plugin to it.
 */
export function SyncSettings({ theme }: PluginSurfaceProps) {
  const settings = useSettings(memorySettings);
  const [viewMode, setViewMode] = useState<"plugin" | "external" | null>(null);
  const queryClient = useQueryClient();
  const getSync = useRpc(syncStatusRpc);
  const sync = useQuery({ queryKey: ["sync"], queryFn: () => getSync({}) });
  const c = theme.colors;

  if (settings.status === "loading" || sync.isLoading) return <ActivityIndicator color={c.foregroundMuted} />;
  if (settings.status !== "ready") return <Text style={{ color: c.statusDanger }}>Settings could not be read.</Text>;
  const values = settings.values as MemorySettings;
  const savedMode = values.sync.mode;
  // The choice is only a view until the user saves: switching must not break the running sync.
  const mode = viewMode ?? savedMode;
  const setMode = (m: "plugin" | "external") => setViewMode(m);
  const s = sync.data;
  const saveAndRefresh = async (next: MemorySettings) => {
    if (await settings.save(next, settings.revision)) {
      setViewMode(null);
      await queryClient.invalidateQueries({ queryKey: ["sync"] });
    }
  };

  return (
    <View style={{ gap: 24 }}>
      <SettingsSection title="How sync runs">
        <View style={{ gap: 8 }}>
          <ModeOption
            theme={theme}
            selected={mode === "plugin"}
            title="Plugin sync"
            badge="Recommended"
            text="The plugin installs its own sync script. Pick a GitHub account, a repository, and run times here."
            onPress={() => setMode("plugin")}
          />
          <ModeOption
            theme={theme}
            selected={mode === "external"}
            title="Your own script"
            text="Run a sync script you wrote yourself. Point the plugin to the script; the plugin sets its job and run times."
            onPress={() => setMode("external")}
          />
        </View>
      </SettingsSection>

      {mode === "plugin" ? (
        <PluginSyncForm theme={theme} values={values} save={(next) => settings.save(next, settings.revision)} initialTimes={s?.times ?? [{ hour: 18, minute: 0 }]} />
      ) : savedMode === "plugin" ? (
        <SwitchBack theme={theme} values={values} save={(next) => settings.save(next, settings.revision)} onDone={() => setViewMode(null)} />
      ) : s ? (
        <>
          <SettingsSection title="Your script">
            <SettingsCard>
              <DraftSave
                theme={theme}
                label="Script path"
                initial={values.sync.scriptPath}
                placeholder={s.scriptPath || "~/path/to/your-sync.sh"}
                hint={
                  s.scriptPath
                    ? `${s.scriptExists ? "Found" : "Not found"}: ${s.scriptPath}. Absolute, ~/..., or relative to the vault. .sh files run with bash; other files must be executable.`
                    : "Absolute, ~/..., or relative to the vault. .sh files run with bash; other files must be executable."
                }
                onSave={(v) => void saveAndRefresh({ ...values, sync: { ...values.sync, mode: "external", scriptPath: v.trim() } })}
              />
              <DraftSave
                theme={theme}
                label="Job label"
                initial={values.sync.launchdLabel}
                placeholder={s.label || "sh.paseo.agent-memory.custom-sync"}
                hint={s.installed ? `Job ${s.label} exists${s.loaded ? " and is on" : " but is off"}.` : `No job yet. Saving the schedule creates ${s.label}.`}
                onSave={(v) => void saveAndRefresh({ ...values, sync: { ...values.sync, mode: "external", launchdLabel: v.trim() } })}
              />
              <DraftSave
                theme={theme}
                label="Log file (optional)"
                initial={values.sync.logPath}
                placeholder={s.logPath || "Read from the job"}
                hint="Where your script's output goes. The plugin reads it for the run history. Lines like '<ISO time> committed 3 files' and 'FAILED: ...' show best."
                onSave={(v) => void saveAndRefresh({ ...values, sync: { ...values.sync, mode: "external", logPath: v.trim() } })}
              />
            </SettingsCard>
          </SettingsSection>
          <SettingsSection title="Schedule">
            <View style={{ padding: 16, borderRadius: 12, backgroundColor: c.surface1, borderWidth: 1, borderColor: c.border }}>
              <ScheduleEditor key={`${s.label}|${s.scriptPath}`} theme={theme} initialTimes={s.times} initialEnabled={s.loaded} scheduler={s.scheduler} disabledReason={s.problem} />
            </View>
          </SettingsSection>
        </>
      ) : null}

      {s ? (
        <SettingsSection title={`Recent runs (${s.runs.length})`}>
          <SettingsCard>
            <SettingsRow label="Git" hint={`${s.git.branch} → ${s.git.remote || "no remote"} · last commit ${relativeTime(s.git.lastCommitAt)}`} />
            {s.runs.length === 0 ? <SettingsRow label="No runs in the log yet" /> : null}
            {s.runs.map((r) => (
              <RunRow key={r.startedAt} theme={theme} run={r} />
            ))}
          </SettingsCard>
        </SettingsSection>
      ) : null}
    </View>
  );
}

function ModeOption({ theme, selected, title, badge, text, onPress }: { theme: Theme; selected: boolean; title: string; badge?: string; text: string; onPress(): void }) {
  const c = theme.colors;
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        gap: 12,
        padding: 14,
        borderRadius: 12,
        borderWidth: selected ? 2 : 1,
        borderColor: selected ? c.accent : c.border,
        backgroundColor: c.surface1,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <View style={{ width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: selected ? c.accent : c.foregroundMuted, alignItems: "center", justifyContent: "center", marginTop: 1 }}>
        {selected ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.accent }} /> : null}
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ color: c.foreground, fontSize: 14, fontWeight: "600" }}>{title}</Text>
          {badge ? (
            <View style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6, backgroundColor: c.surface2 }}>
              <Text style={{ color: c.foreground, fontSize: 11 }}>{badge}</Text>
            </View>
          ) : null}
        </View>
        <Muted theme={theme}>{text}</Muted>
      </View>
    </Pressable>
  );
}

function PluginSyncForm({
  theme,
  values,
  save,
  initialTimes,
}: {
  theme: Theme;
  values: MemorySettings;
  save(next: MemorySettings): Promise<boolean>;
  initialTimes: SyncTime[];
}) {
  const c = theme.colors;
  const toast = useToast();
  const queryClient = useQueryClient();
  const getStatus = useRpc(githubStatusRpc);
  const getRepos = useRpc(githubReposRpc);
  const createRepo = useRpc(githubCreateRepoRpc);
  const testRepo = useRpc(githubTestRpc);
  const apply = useRpc(syncApplyRpc);
  const runNow = useRpc(syncRunNowRpc);

  const status = useQuery({ queryKey: ["github-status"], queryFn: () => getStatus({}) });
  const [account, setAccount] = useState(values.sync.github.account);
  const [repo, setRepo] = useState(values.sync.github.repo);
  const [branch, setBranch] = useState(values.sync.github.branch);
  const [steps, setSteps] = useState(values.sync.steps);
  const [devices, setDevices] = useState<SyncDevices>(values.sync.devices);
  const [embedPreload, setEmbedPreload] = useState(values.sync.embedPreload);
  const [times, setTimes] = useState<SyncTime[]>(sortTimes(initialTimes));
  const [enabled, setEnabled] = useState(true);
  const [filter, setFilter] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [newRepo, setNewRepo] = useState("agent-memory-vault");
  const [turnOff, setTurnOff] = useState<Record<string, boolean>>({});
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string; branches: string[] } | null>(null);

  const shared = devices.role !== "single";
  // Devices share memories through GitHub, so push cannot be off for them.
  const stepsToSave = shared ? { ...steps, push: true } : steps;

  // Defaults once the status loads: the active gh account and the vault's current branch.
  useEffect(() => {
    if (!status.data) return;
    if (!account) setAccount(status.data.accounts.find((a) => a.active)?.login ?? status.data.accounts[0]?.login ?? "");
    if (!branch) setBranch(status.data.vaultBranch);
    setTurnOff(Object.fromEntries(status.data.otherJobs.filter((j) => j.loaded).map((j) => [j.label, true])));
  }, [status.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const repos = useQuery({ queryKey: ["github-repos", account], queryFn: () => getRepos({ account }), enabled: !!account, staleTime: 120_000 });

  // Suggest the repo the vault already pushes to, when this account can push there.
  useEffect(() => {
    if (repo || !repos.data || !status.data) return;
    const match = repos.data.repos.find((r) => status.data!.vaultRemotes.some((u) => u.replace(/\.git$/, "").endsWith("/" + r.nameWithOwner)));
    if (match) setRepo(match.nameWithOwner);
  }, [repos.data, status.data, repo]);

  const shown = useMemo(() => {
    const list = (repos.data?.repos ?? []).filter((r) => !filter || r.nameWithOwner.toLowerCase().includes(filter.toLowerCase()));
    const chosen = list.find((r) => r.nameWithOwner === repo);
    const short = showAll || filter ? list.slice(0, 40) : list.slice(0, 6);
    return chosen && !short.includes(chosen) ? [chosen, ...short] : short;
  }, [repos.data, filter, showAll, repo]);
  const chosen = repos.data?.repos.find((r) => r.nameWithOwner === repo);

  const create = useMutation({
    mutationFn: () => createRepo({ account, name: newRepo.trim() }),
    onSuccess: (r) => {
      toast.show(`Created ${r.repo} (private)`, { variant: "success" });
      setRepo(r.repo);
      void queryClient.invalidateQueries({ queryKey: ["github-repos", account] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const test = useMutation({ mutationFn: () => testRepo({ account, repo, branch: devices.role === "device" && devices.ownBranch ? devices.ownBranch : branch }), onSuccess: setTestResult, onError: (e) => setTestResult({ ok: false, message: errorText(e), branches: [] }) });
  const applyMutation = useMutation({
    mutationFn: async () => {
      const ok = await save({ ...values, sync: { ...values.sync, mode: "plugin", github: { account, repo, branch }, steps: stepsToSave, devices, embedPreload: embedPreload.trim() } });
      if (!ok) throw new Error("Could not save the settings.");
      return apply({ account, repo, branch, steps: stepsToSave, devices, embedPreload: embedPreload.trim(), times, enabled, disableJobs: Object.entries(turnOff).filter(([, v]) => v).map(([k]) => k) });
    },
    onSuccess: (r) => {
      if (r.ok) toast.show(r.message, { variant: "success" });
      else toast.error(r.message);
      void queryClient.invalidateQueries({ queryKey: ["sync"] });
      void queryClient.invalidateQueries({ queryKey: ["github-status"] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const run = useMutation({
    mutationFn: () => runNow({}),
    onSuccess: (r) => {
      if (r.ok) toast.show(r.message, { variant: "success" });
      else toast.error(r.message);
      setTimeout(() => void queryClient.invalidateQueries({ queryKey: ["sync"] }), 3000);
    },
  });

  if (status.isLoading) return <ActivityIndicator color={c.foregroundMuted} />;
  if (!status.data) return <Text style={{ color: c.statusDanger }}>{errorText(status.error)}</Text>;
  const st = status.data;
  const blocked =
    stepsToSave.push && (!account || !repo)
      ? shared
        ? "Pick an account and a repository. Devices share memories through it."
        : "Pick an account and a repository, or turn off Push to GitHub."
      : devicesProblem(devices, branch);
  const canSave = !blocked;
  const label = (t: string) => <Text style={{ color: c.foreground, fontSize: 13, fontWeight: "600" }}>{t}</Text>;

  return (
    <>
      <SettingsSection title="1. GitHub account">
        <View style={{ gap: 8 }}>
          {!st.ghFound ? (
            <CommandHint theme={theme} text="The GitHub CLI (gh) is not installed on this device. Install it, then log in:" command={st.scheduler === "launchd" ? "brew install gh && gh auth login" : "sudo apt install gh && gh auth login"} />
          ) : st.accounts.length === 0 ? (
            <CommandHint theme={theme} text="No GitHub account is logged in to gh. Log in from a terminal, then press Check again:" command="gh auth login" />
          ) : (
            <>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {st.accounts.map((a) => (
                  <Chip
                    key={a.login}
                    theme={theme}
                    label={a.active ? `${a.login} (active in gh)` : a.login}
                    selected={account === a.login}
                    dot={account === a.login ? c.statusSuccess : undefined}
                    onPress={() => {
                      setAccount(a.login);
                      setRepo("");
                      setTestResult(null);
                    }}
                  />
                ))}
              </View>
              <Muted theme={theme}>Accounts come from gh on this device. The sync script asks gh for this account's token at run time; the plugin stores no token.</Muted>
            </>
          )}
          <View style={{ flexDirection: "row" }}>
            <Button theme={theme} compact variant="quiet" label="Check again" icon="RefreshCw" busy={status.isFetching} onPress={() => void status.refetch()} />
          </View>
        </View>
      </SettingsSection>

      {account ? (
        <SettingsSection title="2. Repository">
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 32, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface0 }}>
              <Icon name="Search" size={14} color={c.foregroundMuted} />
              <TextInput
                value={filter}
                onChangeText={setFilter}
                placeholder={`Filter ${repos.data?.repos.length ?? ""} repositories ${account} can push to`}
                placeholderTextColor={c.foregroundMuted}
                autoCapitalize="none"
                accessibilityLabel="Filter repositories"
                style={{ flex: 1, color: c.foreground, fontSize: 13, paddingVertical: 0 }}
              />
            </View>
            {repos.isLoading ? <ActivityIndicator color={c.foregroundMuted} /> : null}
            {repos.error ? <Text style={{ color: c.statusDanger, fontSize: 13 }}>{errorText(repos.error)}</Text> : null}
            <View style={{ borderRadius: 10, borderWidth: 1, borderColor: c.border, overflow: "hidden" }}>
              {shown.map((r, i) => {
                const sel = r.nameWithOwner === repo;
                return (
                  <Pressable
                    key={r.nameWithOwner}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: sel }}
                    onPress={() => {
                      setRepo(r.nameWithOwner);
                      setTestResult(null);
                    }}
                    style={({ pressed }) => ({
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 10,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      borderTopWidth: i ? 1 : 0,
                      borderColor: c.border,
                      backgroundColor: sel ? c.surface2 : pressed ? c.surface1 : "transparent",
                    })}
                  >
                    <Icon name={sel ? "CircleCheck" : "Circle"} size={16} color={sel ? c.accent : c.foregroundMuted} />
                    <Icon name={r.private ? "Lock" : "Globe"} size={13} color={r.private ? c.foregroundMuted : c.statusWarning} />
                    <Text style={{ color: c.foreground, fontSize: 13, flex: 1 }} numberOfLines={1}>
                      {r.nameWithOwner}
                    </Text>
                    <Text style={[{ color: c.foregroundMuted, fontSize: 12 }, tabular]}>{relativeTime(r.updatedAt)}</Text>
                  </Pressable>
                );
              })}
              {!filter && !showAll && (repos.data?.repos.length ?? 0) > shown.length ? (
                <Pressable accessibilityRole="button" onPress={() => setShowAll(true)} style={{ padding: 10, borderTopWidth: 1, borderColor: c.border }}>
                  <Text style={{ color: c.foreground, fontSize: 13 }}>Show more ({(repos.data?.repos.length ?? 0) - shown.length})</Text>
                </Pressable>
              ) : null}
            </View>
            {chosen && !chosen.private ? (
              <Text style={{ color: c.statusWarning, fontSize: 13 }}>This repository is public. Memories can hold hosts, accounts, and internal notes. Pick a private repository.</Text>
            ) : null}
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Muted theme={theme}>Or create a new private repository:</Muted>
              <TextInput
                value={newRepo}
                onChangeText={setNewRepo}
                autoCapitalize="none"
                accessibilityLabel="New repository name"
                style={{ width: 200, height: 32, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: c.border, color: c.foreground, backgroundColor: c.surface0, fontSize: 13 }}
              />
              <Button theme={theme} compact label={`Create in ${account}`} icon="Plus" busy={create.isPending} disabled={!/^[A-Za-z0-9._-]+$/.test(newRepo.trim())} onPress={() => create.mutate()} />
            </View>
          </View>
        </SettingsSection>
      ) : null}

      {account && repo ? (
        <SettingsSection title="3. Branch and connection">
          <SettingsCard>
            <SettingsRow label="Branch" hint={`The vault is on "${st.vaultBranch}". ${devices.role === "device" ? "The main device pushes this branch, and sync here merges it." : "Sync pushes this branch."} It stops if the vault is on another one.`}>
              <TextInput
                value={branch}
                onChangeText={(v) => {
                  setBranch(v.trim());
                  setTestResult(null);
                }}
                autoCapitalize="none"
                accessibilityLabel="Branch"
                style={[{ width: 160, height: 32, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: c.border, color: c.foreground, backgroundColor: c.surface0, fontSize: 13 }, tabular]}
              />
            </SettingsRow>
            <SettingsRow label={`Push to ${repo}`} hint={testResult ? testResult.message : "Check that this account can reach the repository."} error={testResult && !testResult.ok ? testResult.message : undefined}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                {testResult ? <StatusDot color={testResult.ok ? c.statusSuccess : c.statusDanger} size={10} /> : null}
                <Button theme={theme} compact label="Test connection" icon="PlugZap" busy={test.isPending} onPress={() => test.mutate()} />
              </View>
            </SettingsRow>
          </SettingsCard>
        </SettingsSection>
      ) : null}

      {account && repo ? (
        <DevicesSection
          theme={theme}
          devices={devices}
          onChange={setDevices}
          mainBranch={branch}
          remoteBranches={testResult?.branches ?? []}
          status={st}
        />
      ) : null}

      <SettingsSection title="5. What each sync does">
        <SettingsCard>
          <SettingsSwitch
            label="Copy Claude Code memories into the vault"
            hint={st.canImport ? "Runs .scripts/migrate-legacy-memory.ts from your vault, so Codex and other om clients see them too." : "Needs an importer script at .scripts/migrate-legacy-memory.ts in the vault. This vault has none, so this step is skipped."}
            value={steps.importClaude && st.canImport}
            disabled={!st.canImport}
            onValueChange={(v) => setSteps({ ...steps, importClaude: v })}
          />
          <SettingsSwitch
            label="Refresh the search index after new notes"
            hint={st.canIndex ? "Keeps om search current for notes written outside om." : "No QMD install in this vault. Skipped."}
            value={steps.refreshIndex && st.canIndex}
            disabled={!st.canIndex}
            onValueChange={(v) => setSteps({ ...steps, refreshIndex: v })}
          />
          {st.scheduler === "cron" && st.canIndex && steps.refreshIndex ? (
            <Field
              theme={theme}
              label="Node module for the index run (optional)"
              hint="A file that node loads before it makes embeddings, for example a CPU limit on a container host. Most devices do not need it."
              value={embedPreload}
              onChange={setEmbedPreload}
              placeholder="~/path/to/module.mjs"
            />
          ) : null}
          <SettingsRow label="Commit all changes" hint="Always on. A last check blocks the commit if the changes look like an API key or token." />
          <SettingsSwitch
            label="Push to GitHub"
            hint={shared ? "Always on when more than one device writes the vault." : "Push only, never pull. If the remote is ahead, the run stops and tells you."}
            value={stepsToSave.push}
            disabled={shared}
            onValueChange={(v) => setSteps({ ...steps, push: v })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="6. When it runs">
        <View style={{ gap: 16, padding: 16, borderRadius: 12, backgroundColor: c.surface1, borderWidth: 1, borderColor: c.border }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <View style={{ flex: 1, gap: 2 }}>
              {label("Run on a schedule")}
              <Muted theme={theme}>{scheduleHint(st.scheduler)}</Muted>
            </View>
            <Switch value={enabled} onValueChange={setEnabled} accessibilityLabel="Run on a schedule" />
          </View>
          <TimesPicker theme={theme} times={times} onChange={setTimes} />
        </View>
      </SettingsSection>

      {st.otherJobs.some((j) => j.loaded) ? (
        <SettingsSection title="Older sync jobs">
          <SettingsCard>
            {st.otherJobs
              .filter((j) => j.loaded)
              .map((j) => (
                <SettingsSwitch
                  key={j.label}
                  label={`Turn off ${j.name}`}
                  hint="This job also syncs the vault. Turn it off so commits and pushes do not run twice. Its files stay; you can turn it on again later."
                  value={!!turnOff[j.label]}
                  onValueChange={(v) => setTurnOff({ ...turnOff, [j.label]: v })}
                />
              ))}
          </SettingsCard>
        </SettingsSection>
      ) : null}

      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
        {st.pluginInstalled ? <Button theme={theme} label="Run sync now" icon="UploadCloud" busy={run.isPending} onPress={() => run.mutate()} /> : null}
        <Button
          theme={theme}
          variant="primary"
          label={st.pluginInstalled ? "Save changes" : "Save and turn on plugin sync"}
          icon="Check"
          disabled={!canSave}
          busy={applyMutation.isPending}
          onPress={() => applyMutation.mutate()}
        />
      </View>
      {blocked ? <Muted theme={theme}>{blocked}</Muted> : null}
    </>
  );
}

/** Why the device choice cannot be saved yet, or null. */
function devicesProblem(d: SyncDevices, mainBranch: string): string | null {
  if (d.role === "single") return null;
  if (!mainBranch) return "Set the main branch in step 3.";
  if (d.role === "main") return d.deviceBranches.length ? (d.deviceBranches.map((b) => branchProblem(b, mainBranch)).find(Boolean) ?? null) : "Add the branch of at least one other device.";
  return branchProblem(d.ownBranch, mainBranch) ?? sharedDirsProblem(d.sharedClaudeDirs);
}

/** Step 4: what this device does when more than one device writes the vault. */
function DevicesSection({
  theme,
  devices,
  onChange,
  mainBranch,
  remoteBranches,
  status,
}: {
  theme: Theme;
  devices: SyncDevices;
  onChange(d: SyncDevices): void;
  mainBranch: string;
  /** Branch names on GitHub, known after "Test connection". */
  remoteBranches: string[];
  status: { suggestedBranch: string; guardOn: boolean; canMergeDriver: boolean; mergeDriverOn: boolean; canImport: boolean };
}) {
  const c = theme.colors;
  const [draft, setDraft] = useState("");
  const main = mainBranch || "the main branch";
  const add = (name: string) => {
    onChange({ ...devices, deviceBranches: [...new Set([...devices.deviceBranches, name])] });
    setDraft("");
  };
  const name = draft.trim();
  const draftProblem = name ? branchProblem(name, mainBranch) : null;
  const suggestions = remoteBranches.filter((b) => b !== mainBranch && !devices.deviceBranches.includes(b) && !branchProblem(b, mainBranch)).slice(0, 8);
  const ownProblem = devices.ownBranch ? branchProblem(devices.ownBranch, mainBranch) : null;
  const sharedProblem = sharedDirsProblem(devices.sharedClaudeDirs);

  return (
    <SettingsSection title="4. Other devices">
      <View style={{ gap: 8 }}>
        <ModeOption theme={theme} selected={devices.role === "single"} title="Only this device" text="No other device writes this vault." onPress={() => onChange({ ...devices, role: "single" })} />
        <ModeOption
          theme={theme}
          selected={devices.role === "main"}
          title="Main device"
          text={`Each sync merges the branches of your other devices, then pushes ${main}. Choose this on one device only.`}
          onPress={() => onChange({ ...devices, role: "main" })}
        />
        <ModeOption
          theme={theme}
          selected={devices.role === "device"}
          title="Second device"
          text={`Pushes only its own branch. Each sync also merges ${main}, so memories from the main device arrive here.`}
          onPress={() => onChange({ ...devices, role: "device", ownBranch: devices.ownBranch || status.suggestedBranch })}
        />
      </View>
      {devices.role === "single" ? null : (
        <SettingsCard>
          {devices.role === "main" ? (
            <View style={{ gap: 10, padding: 16 }}>
              <Text style={{ color: c.foreground, fontSize: 14 }}>Branches to merge</Text>
              {devices.deviceBranches.length ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {devices.deviceBranches.map((b) => (
                    <Pressable
                      key={b}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove branch ${b}`}
                      onPress={() => onChange({ ...devices, deviceBranches: devices.deviceBranches.filter((x) => x !== b) })}
                      style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 30, paddingHorizontal: 10, borderRadius: 8, backgroundColor: c.surface2 }}
                    >
                      <Text style={{ color: c.foreground, fontSize: 13, fontWeight: "600", flexShrink: 1 }}>{b}</Text>
                      <Icon name="X" size={12} color={c.foregroundMuted} />
                    </Pressable>
                  ))}
                </View>
              ) : (
                <Muted theme={theme}>No branches yet. Add the branch your other device pushes.</Muted>
              )}
              {suggestions.length ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                  <Muted theme={theme}>On GitHub:</Muted>
                  {suggestions.map((b) => (
                    <Chip key={b} theme={theme} label={`Add ${b}`} selected={false} onPress={() => add(b)} />
                  ))}
                </View>
              ) : null}
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <TextInput
                  value={draft}
                  onChangeText={setDraft}
                  onSubmitEditing={() => (name && !draftProblem ? add(name) : undefined)}
                  placeholder="branch-name"
                  placeholderTextColor={c.foregroundMuted}
                  autoCapitalize="none"
                  accessibilityLabel="Branch of another device"
                  style={{ flex: 1, minWidth: 0, maxWidth: 280, height: 32, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: draftProblem ? c.statusDanger : c.border, color: c.foreground, backgroundColor: c.surface0, fontSize: 13 }}
                />
                <Button theme={theme} label="Add branch" icon="Plus" disabled={!name || !!draftProblem} onPress={() => add(name)} />
              </View>
              {draftProblem ? <Text style={{ color: c.statusDanger, fontSize: 13 }}>{draftProblem}</Text> : null}
            </View>
          ) : (
            <Field
              theme={theme}
              label="This device's branch"
              hint={`Only this device pushes it. Add the same name on the main device, under "Branches to merge".`}
              value={devices.ownBranch}
              onChange={(v) => onChange({ ...devices, ownBranch: v.trim() })}
              placeholder={status.suggestedBranch}
              error={ownProblem}
            />
          )}
          {devices.role === "device" && status.canImport ? (
            <Field
              theme={theme}
              label="Shared Claude memory folders (optional)"
              hint="Only when you copied a Claude memory folder from the main device to here. Both devices then update the same notes, not two copies. Write folder=project, with commas between them."
              value={devices.sharedClaudeDirs}
              onChange={(v) => onChange({ ...devices, sharedClaudeDirs: v })}
              placeholder="-home-me-my-app=my-app"
              error={sharedProblem}
            />
          ) : null}
          <SettingsRow
            label="Push guard"
            hint={`${devices.role === "main" ? "Git on this device refuses a push to the branches above." : `Git on this device refuses a push to any branch except ${ownProblem || !devices.ownBranch ? "its own" : devices.ownBranch}.`} ${status.guardOn ? "On now." : "Save turns it on."}`}
          >
            <StatusDot color={status.guardOn ? c.statusSuccess : c.foregroundMuted} size={10} />
          </SettingsRow>
          <SettingsRow
            label="Merge driver"
            hint={
              status.canMergeDriver
                ? `Joins changes when two devices edit the same memory. ${status.mergeDriverOn ? "On now." : "Save turns it on."}`
                : "This vault has no .scripts/merge-memory.py. If two devices edit the same note, sync stops and tells you."
            }
          >
            <StatusDot color={status.canMergeDriver && status.mergeDriverOn ? c.statusSuccess : c.foregroundMuted} size={10} />
          </SettingsRow>
        </SettingsCard>
      )}
    </SettingsSection>
  );
}

/** A label, a full-width input, and a hint or error below it. */
function Field({ theme, label, hint, value, onChange, placeholder, error }: { theme: Theme; label: string; hint: string; value: string; onChange(v: string): void; placeholder: string; error?: string | null }) {
  const c = theme.colors;
  return (
    <View style={{ gap: 6, padding: 16 }}>
      <Text style={{ color: c.foreground, fontSize: 14 }}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={c.foregroundMuted}
        autoCapitalize="none"
        accessibilityLabel={label}
        style={{ height: 32, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: error ? c.statusDanger : c.border, color: c.foreground, backgroundColor: c.surface0, fontSize: 13 }}
      />
      {error ? <Text style={{ color: c.statusDanger, fontSize: 13 }}>{error}</Text> : null}
      <Muted theme={theme}>{hint}</Muted>
    </View>
  );
}

function CommandHint({ theme, text, command }: { theme: Theme; text: string; command: string }) {
  const c = theme.colors;
  const toast = useToast();
  return (
    <View style={{ gap: 6, padding: 12, borderRadius: 10, backgroundColor: c.surface1, borderWidth: 1, borderColor: c.border }}>
      <Text style={{ color: c.foreground, fontSize: 13 }}>{text}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text selectable style={[{ color: c.foreground, fontSize: 13, flex: 1, padding: 8, borderRadius: 6, backgroundColor: c.surface0 }, tabular]}>
          {command}
        </Text>
        <Button
          theme={theme}
          compact
          label="Copy"
          icon="Copy"
          onPress={() => void copyText(command).then(() => toast.show("Copied", { variant: "success" }), () => toast.error("Could not copy."))}
        />
      </View>
    </View>
  );
}

/** Leave plugin sync: turn off the plugin job, optionally turn an older job back on, and save the mode. */
function SwitchBack({ theme, values, save, onDone }: { theme: Theme; values: MemorySettings; save(next: MemorySettings): Promise<boolean>; onDone(): void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const getStatus = useRpc(githubStatusRpc);
  const toggle = useRpc(syncJobToggleRpc);
  const status = useQuery({ queryKey: ["github-status"], queryFn: () => getStatus({}) });
  const [reenable, setReenable] = useState<string>("");
  const old = status.data?.otherJobs ?? [];
  const mutation = useMutation({
    mutationFn: async () => {
      if (status.data) await toggle({ label: status.data.pluginLabel, enabled: false });
      if (reenable) {
        const r = await toggle({ label: reenable, enabled: true });
        if (!r.ok) throw new Error(r.message);
      }
      if (!(await save({ ...values, sync: { ...values.sync, mode: "external", launchdLabel: reenable || values.sync.launchdLabel } }))) throw new Error("Could not save the settings.");
    },
    onSuccess: () => {
      toast.show("Plugin sync is off. Your own script is in charge now.", { variant: "success" });
      void queryClient.invalidateQueries();
      onDone();
    },
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <SettingsSection title="Switch back">
      <View style={{ gap: 10, padding: 16, borderRadius: 12, backgroundColor: theme.colors.surface1, borderWidth: 1, borderColor: theme.colors.border }}>
        <Muted theme={theme} size={13}>
          Plugin sync is on now. Switching back turns off the plugin's job. The plugin's script stays on disk.
        </Muted>
        {old.length ? (
          <View style={{ gap: 6 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>Turn this job on again</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              <Chip theme={theme} label="None" selected={!reenable} onPress={() => setReenable("")} />
              {old.map((j) => (
                <Chip key={j.label} theme={theme} label={j.name} selected={reenable === j.label} onPress={() => setReenable(j.label)} />
              ))}
            </View>
          </View>
        ) : null}
        <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
          <Button theme={theme} variant="primary" label="Switch to my own script" busy={mutation.isPending} onPress={() => mutation.mutate()} />
        </View>
      </View>
    </SettingsSection>
  );
}
