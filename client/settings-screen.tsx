import { type PluginSurfaceProps, useRpc, useSettings } from "@getpaseo/plugin/client";
import { Icon, SettingsAction, SettingsCard, SettingsRow, SettingsSection, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { omHealthRpc, registryRpc, registrySaveRpc, setupRpc, syncStatusRpc } from "../shared/contracts";
import { type MemorySettings, memorySettings } from "../shared/settings";
import { Button, errorText, Muted, relativeTime, StatusDot, tabular } from "./kit";
import { ScheduleEditor } from "./schedule-editor";

// ---------- General ----------

export function GeneralSettings({ theme }: PluginSurfaceProps) {
  const settings = useSettings(memorySettings);
  const detect = useRpc(setupRpc);
  const omHealth = useRpc(omHealthRpc);
  const toast = useToast();
  const queryClient = useQueryClient();
  const setup = useQuery({ queryKey: ["setup"], queryFn: () => detect({}) });
  const health = useMutation({ mutationFn: () => omHealth({}) });
  const c = theme.colors;

  if (settings.status === "loading") return <ActivityIndicator color={c.foregroundMuted} />;
  if (settings.status !== "ready") {
    return <Text style={{ color: c.statusDanger }}>{"error" in settings ? String(settings.error) : "Settings could not be read."}</Text>;
  }
  const values = settings.values as MemorySettings;
  const save = async (next: MemorySettings) => {
    const ok = await settings.save(next, settings.revision);
    if (ok) {
      toast.show("Saved", { variant: "success" });
      void queryClient.invalidateQueries();
    } else {
      toast.error(settings.saveError ? String(settings.saveError) : "Could not save.");
    }
  };

  return (
    <View style={{ gap: 24 }}>
      <SettingsSection title="Vault">
        <SettingsCard>
          <SettingsRow
            label="Vault found"
            hint={setup.data ? (setup.data.vaultOk ? setup.data.vaultPath : setup.data.problem ?? "") : "Checking…"}
            error={setup.data && !setup.data.vaultOk ? "No obsidian-mind vault at this path." : undefined}
          >
            {setup.data ? <StatusDot color={setup.data.vaultOk ? c.statusSuccess : c.statusDanger} size={10} /> : <ActivityIndicator size="small" color={c.foregroundMuted} />}
          </SettingsRow>
          <DraftSave
            theme={theme}
            label="Vault path"
            hint="Leave empty to use the vault that om is registered with. Use ~ for your home folder."
            initial={values.vaultPath}
            placeholder={setup.data?.candidates[0] ?? "~/path/to/vault"}
            onSave={(v) => save({ ...values, vaultPath: v.trim() })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="om server">
        <SettingsCard>
          <SettingsRow label="Node for om" hint={setup.data?.nodePath ? `${setup.data.nodePath} (${setup.data.nodeVersion})` : "om needs Node 24 or newer. None was found."} />
          <DraftSave theme={theme} label="Node path (optional)" initial={values.nodePath} placeholder="Detect automatically" onSave={(v) => save({ ...values, nodePath: v.trim() })} />
          <SettingsAction label="Check om" hint="Starts om once and shows its health report. The first start can take 10 seconds." actionLabel={health.isPending ? "Checking…" : "Check"} disabled={health.isPending} onPress={() => health.mutate()} />
          {health.data ? (
            <SettingsRow label={health.data.ok ? "om answered" : "om did not answer"} error={health.data.ok ? undefined : health.data.text}>
              <Text selectable style={[{ color: c.foregroundMuted, fontSize: 12, lineHeight: 17 }, tabular]}>
                {health.data.ok ? health.data.text : ""}
              </Text>
            </SettingsRow>
          ) : null}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Sync job">
        <SettingsCard>
          <DraftSave
            theme={theme}
            label="launchd label"
            initial={values.sync.launchdLabel}
            placeholder={setup.data?.launchdCandidates[0] ? `Found: ${setup.data.launchdCandidates[0]}` : "for example com.example.vault-sync"}
            hint="Leave empty to use the launchd job that already runs a script in the vault."
            onSave={(v) => save({ ...values, sync: { ...values.sync, launchdLabel: v.trim() } })}
          />
          <DraftSave
            theme={theme}
            label="Sync script"
            initial={values.sync.scriptPath}
            placeholder=".scripts/eod-push.sh"
            hint="Relative to the vault, or an absolute path. Used when the plugin creates a new job."
            onSave={(v) => save({ ...values, sync: { ...values.sync, scriptPath: v.trim() || ".scripts/eod-push.sh" } })}
          />
          <DraftSave
            theme={theme}
            label="Log file (optional)"
            initial={values.sync.logPath}
            placeholder="Read from the launchd job"
            onSave={(v) => save({ ...values, sync: { ...values.sync, logPath: v.trim() } })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Maintenance agents">
        <SettingsCard>
          <DraftSave
            theme={theme}
            label="Provider and model"
            initial={values.agentProvider}
            placeholder="claude"
            hint='Agents start in the vault folder. Use a provider id such as "claude" or "codex", or "provider/model".'
            onSave={(v) => save({ ...values, agentProvider: v.trim() || "claude" })}
          />
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}

/** A text row that keeps its draft until the user presses Save. */
function DraftSave({
  theme,
  label,
  initial,
  placeholder,
  hint,
  onSave,
}: {
  theme: PluginSurfaceProps["theme"];
  label: string;
  initial: string;
  placeholder?: string;
  hint?: string;
  onSave(v: string): void;
}) {
  const [draft, setDraft] = useState(initial);
  useEffect(() => setDraft(initial), [initial]);
  const c = theme.colors;
  return (
    <SettingsRow label={label} hint={hint}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder={placeholder}
          placeholderTextColor={c.foregroundMuted}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel={label}
          style={{ flex: 1, minWidth: 180, height: 32, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: c.border, color: c.foreground, backgroundColor: c.surface0, fontSize: 13 }}
        />
        <Button theme={theme} compact label="Save" disabled={draft === initial} onPress={() => onSave(draft)} />
      </View>
    </SettingsRow>
  );
}

// ---------- Sync ----------

export function SyncSettings({ theme }: PluginSurfaceProps) {
  const getSync = useRpc(syncStatusRpc);
  const sync = useQuery({ queryKey: ["sync"], queryFn: () => getSync({}) });
  const c = theme.colors;
  if (sync.isLoading) return <ActivityIndicator color={c.foregroundMuted} />;
  if (sync.error || !sync.data) return <Text style={{ color: c.statusDanger }}>{errorText(sync.error)}</Text>;
  const s = sync.data;
  return (
    <View style={{ gap: 24 }}>
      <SettingsSection title="Schedule">
        <View style={{ padding: 16, borderRadius: 12, backgroundColor: c.surface1, borderWidth: 1, borderColor: c.border }}>
          <ScheduleEditor theme={theme} initialTimes={s.times} initialEnabled={s.loaded} disabledReason={s.problem} />
        </View>
      </SettingsSection>
      <SettingsSection title="Job">
        <SettingsCard>
          <SettingsRow label="launchd label" hint={s.label || "Not set"} />
          <SettingsRow label="Script" hint={s.scriptPath} error={s.scriptExists ? undefined : "Not found"} />
          <SettingsRow label="Log" hint={s.logPath} />
          <SettingsRow label="Git" hint={`${s.git.branch} → ${s.git.remote || "no remote"} · last commit ${relativeTime(s.git.lastCommitAt)}`} />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title={`Recent runs (${s.runs.length})`}>
        <SettingsCard>
          {s.runs.length === 0 ? <SettingsRow label="No runs in the log yet" /> : null}
          {s.runs.map((r) => (
            <RunRow key={r.startedAt} theme={theme} run={r} />
          ))}
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}

function RunRow({ theme, run }: { theme: PluginSurfaceProps["theme"]; run: { startedAt: string; ok: boolean; summary: string; lines: string[] } }) {
  const [open, setOpen] = useState(false);
  const c = theme.colors;
  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 6 }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <StatusDot color={run.ok ? c.statusSuccess : c.statusDanger} />
        <Text style={[{ color: c.foreground, fontSize: 13, flex: 1 }, tabular]} numberOfLines={1}>
          {new Date(run.startedAt).toLocaleString()} · {run.summary}
        </Text>
        <Icon name={open ? "ChevronUp" : "ChevronDown"} size={14} color={c.foregroundMuted} />
      </Pressable>
      {open ? (
        <Text selectable style={[{ color: c.foregroundMuted, fontSize: 12, lineHeight: 18, paddingLeft: 16 }, tabular]}>
          {run.lines.join("\n")}
        </Text>
      ) : null}
    </View>
  );
}

// ---------- Projects (om-projects.json) ----------

export function ProjectSettings({ theme }: PluginSurfaceProps) {
  const getRegistry = useRpc(registryRpc);
  const saveRegistry = useRpc(registrySaveRpc);
  const toast = useToast();
  const queryClient = useQueryClient();
  const registry = useQuery({ queryKey: ["registry"], queryFn: () => getRegistry({}) });
  const [rows, setRows] = useState<Array<{ remote: string; project: string }>>([]);
  useEffect(() => {
    if (registry.data) setRows(registry.data.remotes);
  }, [registry.data]);
  const mutation = useMutation({
    mutationFn: () => saveRegistry({ remotes: rows.filter((r) => r.remote.trim() && r.project.trim()) }),
    onSuccess: (r) => {
      if (r.ok) toast.show(r.message, { variant: "success" });
      else toast.error(r.message);
      void queryClient.invalidateQueries();
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const c = theme.colors;
  if (registry.isLoading) return <ActivityIndicator color={c.foregroundMuted} />;
  if (!registry.data) return <Text style={{ color: c.statusDanger }}>{errorText(registry.error)}</Text>;
  const changed = JSON.stringify(rows) !== JSON.stringify(registry.data.remotes);
  const invalid = rows.some((r) => (r.remote.trim() || r.project.trim()) && !/^[a-z0-9][a-z0-9._-]*$/.test(r.project.trim()));
  const input = (value: string, onChange: (v: string) => void, placeholder: string, label: string, flex: number) => (
    <TextInput
      value={value}
      onChangeText={onChange}
      placeholder={placeholder}
      placeholderTextColor={c.foregroundMuted}
      autoCapitalize="none"
      autoCorrect={false}
      accessibilityLabel={label}
      style={{ flex, minWidth: 0, height: 32, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: c.border, color: c.foreground, backgroundColor: c.surface0, fontSize: 13 }}
    />
  );
  return (
    <View style={{ gap: 24 }}>
      <Muted theme={theme} size={13}>
        om finds the project of each agent from the git remote of its repo, using this list ({registry.data.path}). A repo that is not here falls back to its folder name, so its memories get the wrong project.
      </Muted>

      {registry.data.unknownCallers.length ? (
        <SettingsSection title="Seen, but not in the list">
          <SettingsCard>
            {registry.data.unknownCallers.slice(0, 12).map((u) => (
              <SettingsRow key={u.caller} label={u.caller} hint={`${u.calls} ${u.calls === 1 ? "call" : "calls"}, last ${relativeTime(u.lastSeen)}. Add the repo remote below to map it to a project.`}>
                <Button theme={theme} compact label="Add row" icon="Plus" onPress={() => setRows([...rows, { remote: "github.com/<org>/<repo>", project: u.caller }])} />
              </SettingsRow>
            ))}
          </SettingsCard>
        </SettingsSection>
      ) : null}

      <SettingsSection title={`Projects (${rows.length})`}>
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Text style={{ flex: 3, color: c.foregroundMuted, fontSize: 12 }}>Git remote (host/org/repo)</Text>
            <Text style={{ flex: 2, color: c.foregroundMuted, fontSize: 12 }}>Project id</Text>
            <View style={{ width: 32 }} />
          </View>
          {rows.map((r, i) => (
            <View key={i} style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
              {input(r.remote, (v) => setRows(rows.map((x, j) => (j === i ? { ...x, remote: v } : x))), "github.com/org/repo", `Remote of row ${i + 1}`, 3)}
              {input(r.project, (v) => setRows(rows.map((x, j) => (j === i ? { ...x, project: v } : x))), "project-id", `Project id of row ${i + 1}`, 2)}
              <Pressable accessibilityRole="button" accessibilityLabel={`Remove row ${i + 1}`} onPress={() => setRows(rows.filter((_, j) => j !== i))} style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}>
                <Icon name="Trash2" size={15} color={c.foregroundMuted} />
              </Pressable>
            </View>
          ))}
          {invalid ? <Text style={{ color: c.statusWarning, fontSize: 12 }}>Project ids use lowercase letters, numbers, dots, dashes, and underscores.</Text> : null}
          <View style={{ flexDirection: "row", gap: 8, justifyContent: "space-between", marginTop: 4 }}>
            <Button theme={theme} label="Add project" icon="Plus" onPress={() => setRows([...rows, { remote: "", project: "" }])} />
            <Button theme={theme} variant="primary" label="Save list" icon="Check" disabled={!changed || invalid} busy={mutation.isPending} onPress={() => mutation.mutate()} />
          </View>
        </View>
      </SettingsSection>
    </View>
  );
}
