import { type PluginSurfaceProps, useRpc } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsRow, SettingsSection, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ActivityIndicator, Text, View } from "react-native";
import { downloadBytes, type SearchStatus, searchDownloadRpc, searchStatusRpc, searchTimeRecallRpc, searchToggleRpc } from "../shared/contracts";
import { Button, errorText, relativeTime, StatusDot, tabular } from "./kit";

type Theme = PluginSurfaceProps["theme"];

const ROLE_LABEL: Record<string, string> = { embed: "embedding", rerank: "reranker" };

/** Decimal units, so the numbers match the download size people see elsewhere ("1.28 GB"). */
export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  if (bytes >= 1e3) return `${Math.round(bytes / 1e3)} KB`;
  return `${Math.max(0, Math.round(bytes))} B`;
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/** Sum of the model sizes, or 0 when one size is not known yet. */
function modelsTotal(status: SearchStatus): number {
  if (!status.models.length || status.models.some((m) => m.sizeBytes <= 0)) return 0;
  return status.models.reduce((sum, m) => sum + m.sizeBytes, 0);
}

/** Percent and text for the progress row. Percent is null when no total is known. */
export function progressLine(status: SearchStatus): { percent: number | null; text: string } | null {
  const p = status.progress;
  if (!p) return null;
  const model = status.models[p.index];
  const which = `model ${p.index + 1} of ${status.models.length || 1}${model ? ` (${ROLE_LABEL[model.role] ?? model.role})` : ""}`;
  const all = modelsTotal(status);
  let done: number;
  let total: number;
  if (all > 0) {
    // Models that are already on disk count as done; the current file counts by its bytes.
    const before = status.models.reduce((sum, m, i) => (i !== p.index && m.present ? sum + m.sizeBytes : sum), 0);
    // While the file is checked (sha256) its download is complete.
    done = before + (p.phase === "verify" ? model?.sizeBytes ?? 0 : Math.min(p.doneBytes, model?.sizeBytes ?? p.doneBytes));
    total = all;
  } else {
    done = p.doneBytes;
    total = p.totalBytes;
  }
  const percent = total > 0 ? Math.max(0, Math.min(100, Math.floor((done / total) * 100))) : null;
  const parts: string[] = [];
  if (percent !== null) parts.push(`${percent}%`);
  if (p.phase === "verify") parts.push("Checking file (sha256)");
  else parts.push(total > 0 ? `${formatBytes(done)} of ${formatBytes(total)}` : `${formatBytes(done)} so far`);
  parts.push(which);
  return { percent, text: parts.join(" · ") };
}

/** Title, hint, and dot color of the State row. */
function stateRow(status: SearchStatus, c: Theme["colors"]): { title: string; hint: string; dot: string | "spinner" } {
  switch (status.state) {
    case "no-qmd":
      return { title: "Search is not installed", hint: "This vault has no QMD. om finds notes by keyword only.", dot: c.foregroundMuted };
    case "needs-models": {
      const bytes = downloadBytes(status);
      const size = bytes > 0 ? formatBytes(bytes) : "the models";
      return { title: "Search models are missing", hint: `om would download ${size} in every session and wait. Download them once here.`, dot: c.statusWarning };
    }
    case "downloading":
      return { title: "Downloading search models", hint: "Search is off until both models are ready. You can close this screen.", dot: "spinner" };
    case "failed":
      return { title: "Download failed", hint: firstLine(status.error) || "The download stopped. Try again.", dot: c.statusDanger };
    case "off":
      return { title: "Search is off", hint: "om finds notes by keyword only. Models stay on disk.", dot: c.foregroundMuted };
    case "ready":
      if (status.slow) {
        const took = status.lastRecall ? `The last recall took ${seconds(status.lastRecall.ms)}. ` : "";
        return { title: "Search is slow on this device", hint: `${took}Turn search off to make recall fast.`, dot: c.statusWarning };
      }
      return {
        title: "Search is on",
        hint: status.gpu.found ? "Keyword + semantic search with the reranker." : "Keyword + semantic search. If a recall is slow, time one and turn search off.",
        dot: c.statusSuccess,
      };
  }
}

function firstLine(text: string | null): string {
  return (text ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
}

/** The one next action for the state, or null. */
function switchAction(status: SearchStatus): { kind: "download" | "on" | "off"; label: string; button: string; hint: string } | null {
  const allPresent = status.models.length > 0 && status.models.every((m) => m.present);
  const bytes = downloadBytes(status);
  const size = bytes > 0 ? formatBytes(bytes) : "the models";
  switch (status.state) {
    case "ready":
      return { kind: "off", label: "Search", button: "Turn search off", hint: "om finds notes by keyword only. Recall gets fast. Models stay on disk." };
    case "off":
      return allPresent
        ? { kind: "on", label: "Search", button: "Turn search on", hint: "om uses keyword and semantic search again." }
        : { kind: "download", label: "Models", button: "Download models", hint: `Downloads ${size} once. Search turns on when both models are ready.` };
    case "needs-models":
      return { kind: "download", label: "Models", button: "Download models", hint: `Downloads ${size} once. Search is off until both models are ready.` };
    case "failed":
      return { kind: "download", label: "Models", button: "Retry download", hint: "Starts the download again." };
    default:
      return null;
  }
}

export function SearchSettings({ theme }: { theme: Theme }) {
  const getStatus = useRpc(searchStatusRpc);
  const download = useRpc(searchDownloadRpc);
  const toggle = useRpc(searchToggleRpc);
  const timeRecall = useRpc(searchTimeRecallRpc);
  const toast = useToast();
  const queryClient = useQueryClient();
  const c = theme.colors;

  const status = useQuery({
    queryKey: ["search-status"],
    queryFn: () => getStatus({}),
    refetchInterval: (q) => (q.state.data?.state === "downloading" ? 2_000 : false),
  });

  const done = (r: { ok: boolean; message: string }) => {
    if (r.ok) toast.show(r.message, { variant: "success" });
    else toast.error(r.message);
  };
  const settle = () => {
    void queryClient.invalidateQueries({ queryKey: ["search-status"] });
    void queryClient.invalidateQueries({ queryKey: ["overview"] });
  };
  const fail = (e: unknown) => toast.error(errorText(e));

  const downloadMutation = useMutation({ mutationFn: () => download({}), onSuccess: done, onError: fail, onSettled: settle });
  const toggleMutation = useMutation({ mutationFn: (on: boolean) => toggle({ on }), onSuccess: done, onError: fail, onSettled: settle });
  const recallMutation = useMutation({ mutationFn: () => timeRecall({}), onSuccess: done, onError: fail, onSettled: settle });
  const anyBusy = downloadMutation.isPending || toggleMutation.isPending || recallMutation.isPending;

  if (status.isLoading) {
    return (
      <SettingsSection title="Search">
        <SettingsCard>
          <SettingsRow label="Search" hint="Checking…">
            <ActivityIndicator size="small" color={c.foregroundMuted} />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    );
  }

  if (!status.data) {
    return (
      <SettingsSection title="Search">
        <SettingsCard>
          <SettingsRow label="Could not read search state" hint={errorText(status.error)}>
            <StatusDot color={c.statusDanger} size={10} />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    );
  }

  const s = status.data;
  const row = stateRow(s, c);
  const progress = s.state === "downloading" ? progressLine(s) : null;
  const action = switchAction(s);
  const gpuText = s.gpu.reason || (s.gpu.found ? "GPU found." : "No GPU found. The reranker is slow on a CPU.");
  const recallHint = s.lastRecall
    ? `Last recall: ${seconds(s.lastRecall.ms)} (${relativeTime(s.lastRecall.at)}).`
    : "Runs one om recall and shows how long it takes. It can take a few minutes on CPU.";

  const runAction = () => {
    if (!action) return;
    if (action.kind === "download") downloadMutation.mutate();
    else toggleMutation.mutate(action.kind === "on");
  };
  const actionBusy = action?.kind === "download" ? downloadMutation.isPending : toggleMutation.isPending;

  return (
    <SettingsSection title="Search">
      <SettingsCard>
        <SettingsRow label={row.title} hint={row.hint}>
          {row.dot === "spinner" ? <ActivityIndicator size="small" color={c.accent} /> : <StatusDot color={row.dot} size={10} />}
        </SettingsRow>

        {s.state === "downloading" ? (
          <View style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 8 }}>
            <View
              accessibilityRole="progressbar"
              accessibilityLabel="Download progress"
              accessibilityValue={progress?.percent != null ? { min: 0, max: 100, now: progress.percent } : undefined}
              style={{ height: 6, borderRadius: 3, backgroundColor: c.surface2, overflow: "hidden" }}
            >
              <View style={{ height: 6, borderRadius: 3, backgroundColor: c.accent, width: `${progress?.percent ?? 0}%` }} />
            </View>
            <Text style={[{ color: c.foregroundMuted, fontSize: 12, lineHeight: 17 }, tabular]} numberOfLines={2}>
              {progress ? progress.text : "Starting the download…"}
            </Text>
          </View>
        ) : null}

        <SettingsRow label="Device" hint={gpuText} />

        {s.state === "ready" ? (
          <SettingsRow label="Speed" hint={recallHint}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {s.slow ? <Text style={{ color: c.statusWarning, fontSize: 13, fontWeight: "600" }}>Slow</Text> : null}
              <Button theme={theme} compact label="Time one recall" busy={recallMutation.isPending} disabled={anyBusy} onPress={() => recallMutation.mutate()} />
            </View>
          </SettingsRow>
        ) : null}

        {action ? (
          <SettingsRow label={action.label} hint={action.hint}>
            <Button
              theme={theme}
              compact
              variant={action.kind === "on" || action.kind === "download" || s.slow ? "primary" : "secondary"}
              label={action.button}
              busy={actionBusy}
              disabled={anyBusy}
              onPress={runAction}
            />
          </SettingsRow>
        ) : null}
      </SettingsCard>
    </SettingsSection>
  );
}
