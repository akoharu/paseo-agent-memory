import { usePaseo, useRpc, useSettings } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { agentPreviewRpc, agentStartRpc, type AgentTask } from "../shared/contracts";
import { type MemorySettings, memorySettings } from "../shared/settings";
import { Button, Chip, errorText, Muted, tabular, type Theme } from "./kit";

export interface AgentRequest {
  task: AgentTask;
  noteId?: string;
  /** Pre-filled corrected fact for "correct-note". */
  correction?: string;
}

interface Option {
  id: string;
  label: string;
  description?: string;
  isDefault?: boolean;
}

interface ProviderChoice {
  id: string;
  label: string;
  modes: Option[];
  defaultModeId?: string;
  models: Array<{ id: string; label: string; isDefault: boolean; thinking: Option[]; defaultThinkingId?: string }>;
}

type Snapshot = Awaited<ReturnType<ReturnType<typeof usePaseo>["providers"]["snapshot"]>>;

/** Providers that can start agents now, with their modes, models, and each model's thinking levels. */
function readProviders(snapshot: Snapshot): ProviderChoice[] {
  const sets = snapshot.compactSnapshot?.thinkingSets ?? [];
  const compact = new Map((snapshot.compactSnapshot?.entries ?? []).map((e) => [e.provider, e.models ?? []]));
  return snapshot.entries
    .filter((e) => String(e.status) === "ready" && e.enabled !== false)
    .map((e) => {
      const full = e.models ?? [];
      const models = full.length
        ? full.map((m) => ({
            id: m.id,
            label: m.label ?? m.id,
            selectable: m.isSelectable !== false,
            isDefault: m.isDefault === true,
            thinking: (m.thinkingOptions ?? []) as Option[],
            defaultThinkingId: m.defaultThinkingOptionId ?? m.thinkingOptions?.find((o) => o.isDefault)?.id,
          }))
        : (compact.get(e.provider) ?? []).map((m) => {
            const set = m.thinkingSet === undefined ? undefined : sets[m.thinkingSet];
            return {
              id: m.id,
              label: m.label ?? m.id,
              selectable: m.isSelectable !== false,
              isDefault: m.isDefault === true,
              thinking: (set?.options ?? []) as Option[],
              defaultThinkingId: set?.defaultOptionId ?? set?.options.find((o) => o.isDefault)?.id,
            };
          });
      return {
        id: e.provider,
        label: e.label ?? e.provider,
        modes: (e.modes ?? []) as Option[],
        defaultModeId: e.defaultModeId ?? undefined,
        models: models.filter((m) => m.selectable),
      };
    })
    .filter((p) => p.models.length > 0);
}

function pick(options: Option[], ...candidates: Array<string | null | undefined>): string {
  for (const c of candidates) if (c && options.some((o) => o.id === c)) return c;
  return options.find((o) => o.isDefault)?.id ?? options[0]?.id ?? "";
}

/** Modes that let the agent act without asking. The sheet says so before it starts. */
function isRisky(mode: Option | undefined): boolean {
  const text = `${mode?.id ?? ""} ${mode?.label ?? ""}`.toLowerCase();
  return /bypass|full access|full-access|yolo|dangerous/.test(text);
}

/**
 * Confirm a maintenance agent before it starts: what it will do, in which folder,
 * and with which provider, model, thinking level, and mode. The last choice is remembered.
 */
export function AgentSheet({
  theme,
  request,
  onClose,
  onStarted,
}: {
  theme: Theme;
  request: AgentRequest | null;
  onClose(): void;
  onStarted(agentId: string): void;
}) {
  const c = theme.colors;
  const paseo = usePaseo();
  const toast = useToast();
  const settings = useSettings(memorySettings);
  const preview = useRpc(agentPreviewRpc);
  const start = useRpc(agentStartRpc);
  const saved = settings.status === "ready" ? (settings.values as MemorySettings) : null;

  const providers = useQuery({ queryKey: ["providers"], queryFn: async () => readProviders(await paseo.providers.snapshot()), enabled: !!request, staleTime: 60_000 });
  const [correction, setCorrection] = useState("");
  const previewQuery = useQuery({
    queryKey: ["agent-preview", request?.task, request?.noteId],
    queryFn: () => preview({ task: request!.task, noteId: request!.noteId }),
    enabled: !!request,
  });

  const [providerId, setProviderId] = useState("");
  const [modelId, setModelId] = useState("");
  const [thinkingPick, setThinkingPick] = useState<string | null>(null);
  const [modePick, setModePick] = useState<string | null>(null);
  const [allModels, setAllModels] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);

  // Seed from the saved choice each time the sheet opens.
  useEffect(() => {
    if (!request || !providers.data || !saved) return;
    const [p, m] = (saved.agentProvider || "claude").split("/");
    const provider = providers.data.find((x) => x.id === p) ?? providers.data[0];
    setProviderId(provider?.id ?? "");
    setModelId(provider?.models.some((x) => x.id === m) ? m! : "");
    setThinkingPick(null);
    setModePick(null);
    setAllModels(false);
    setShowPrompt(false);
    setCorrection(request.correction ?? "");
  }, [request, providers.data, saved?.agentProvider]); // eslint-disable-line react-hooks/exhaustive-deps

  const provider = providers.data?.find((x) => x.id === providerId);
  const model = provider?.models.find((x) => (modelId ? x.id === modelId : x.isDefault)) ?? provider?.models[0];
  const thinking = pick(model?.thinking ?? [], thinkingPick, saved?.agentThinkingId, model?.defaultThinkingId);
  const modeId = pick(provider?.modes ?? [], modePick, saved?.agentModeId, provider?.defaultModeId);
  const mode = provider?.modes.find((x) => x.id === modeId);
  const visibleModels = useMemo(() => {
    const list = provider?.models ?? [];
    if (allModels) return list;
    const short = list.slice(0, 5);
    return model && !short.includes(model) ? [...short, model] : short;
  }, [provider, allModels, model]);

  const needsCorrection = request?.task === "correct-note";
  const mutation = useMutation({
    mutationFn: async () => {
      const providerValue = `${provider!.id}/${model!.id}`;
      const result = await start({
        task: request!.task,
        noteId: request!.noteId,
        correction: needsCorrection ? correction : undefined,
        provider: providerValue,
        modeId: modeId || undefined,
        thinkingOptionId: thinking || undefined,
      });
      if (settings.status === "ready") {
        void settings.save({ ...(settings.values as MemorySettings), agentProvider: providerValue, agentModeId: modeId, agentThinkingId: thinking }, settings.revision);
      }
      return result;
    },
    onSuccess: (r) => {
      toast.show(`Agent started: ${r.title}`, { variant: "success" });
      onStarted(r.agentId);
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const label = (text: string) => <Text style={{ color: c.foreground, fontSize: 13, fontWeight: "600" }}>{text}</Text>;

  return (
    <Modal title={previewQuery.data?.title ?? "Start an agent"} icon={<Icon name="Bot" size={18} color={c.foreground} />} open={!!request} onOpenChange={(o) => !o && onClose()}>
      <Modal.Content>
        {providers.isLoading || previewQuery.isLoading ? <ActivityIndicator color={c.foregroundMuted} /> : null}
        {providers.error ? <Text style={{ color: c.statusDanger }}>{errorText(providers.error)}</Text> : null}
        {providers.data && providers.data.length === 0 ? <Text style={{ color: c.statusWarning }}>No provider is ready. Set one up in Paseo settings first.</Text> : null}
        {provider && model ? (
          <View style={{ gap: 16 }}>
            <Muted theme={theme} size={13}>
              Runs in {previewQuery.data?.cwd ?? "the vault"}. The agent changes memories only through om and does not commit.
            </Muted>

            {needsCorrection ? (
              <View style={{ gap: 6 }}>
                {label("What is true now?")}
                <TextInput
                  value={correction}
                  onChangeText={setCorrection}
                  multiline
                  placeholder="State the corrected fact in one or two sentences."
                  placeholderTextColor={c.foregroundMuted}
                  accessibilityLabel="Corrected fact"
                  style={{ minHeight: 72, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: c.border, color: c.foreground, backgroundColor: c.surface0, fontSize: 13, textAlignVertical: "top" }}
                />
              </View>
            ) : null}

            {providers.data!.length > 1 ? (
              <View style={{ gap: 6 }}>
                {label("Provider")}
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {providers.data!.map((p) => (
                    <Chip
                      key={p.id}
                      theme={theme}
                      label={p.label}
                      selected={p.id === provider.id}
                      onPress={() => {
                        setProviderId(p.id);
                        setModelId("");
                        setThinkingPick(null);
                        setModePick(null);
                      }}
                    />
                  ))}
                </View>
              </View>
            ) : null}

            <View style={{ gap: 6 }}>
              {label("Model")}
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {visibleModels.map((m) => (
                  <Chip
                    key={m.id}
                    theme={theme}
                    label={m.isDefault ? `${m.label} (default)` : m.label}
                    selected={m.id === model.id}
                    onPress={() => {
                      setModelId(m.id);
                      setThinkingPick(null);
                    }}
                  />
                ))}
                {!allModels && provider.models.length > visibleModels.length ? (
                  <Chip theme={theme} label={`More models (${provider.models.length - visibleModels.length})`} selected={false} onPress={() => setAllModels(true)} />
                ) : null}
              </View>
            </View>

            {model.thinking.length ? (
              <View style={{ gap: 6 }}>
                {label("Thinking")}
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {model.thinking.map((t) => (
                    <Chip key={t.id} theme={theme} label={t.label || t.id} selected={t.id === thinking} onPress={() => setThinkingPick(t.id)} />
                  ))}
                </View>
              </View>
            ) : null}

            {provider.modes.length ? (
              <View style={{ gap: 6 }}>
                {label("Mode")}
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {provider.modes.map((m) => (
                    <Chip key={m.id} theme={theme} label={m.label || m.id} selected={m.id === modeId} onPress={() => setModePick(m.id)} />
                  ))}
                </View>
                {mode?.description ? <Muted theme={theme}>{mode.description}</Muted> : null}
                {isRisky(mode) ? (
                  <Text style={{ color: c.statusWarning, fontSize: 12 }}>This mode lets the agent run commands and edit files without asking you first.</Text>
                ) : null}
              </View>
            ) : null}

            <View style={{ gap: 6 }}>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: showPrompt }} onPress={() => setShowPrompt(!showPrompt)} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Icon name={showPrompt ? "ChevronDown" : "ChevronRight"} size={14} color={c.foregroundMuted} />
                <Text style={{ color: c.foreground, fontSize: 13, fontWeight: "600" }}>Prompt the agent gets</Text>
              </Pressable>
              {showPrompt && previewQuery.data ? (
                <Text selectable style={[{ color: c.foregroundMuted, fontSize: 12, lineHeight: 18, padding: 10, borderRadius: 8, backgroundColor: c.surface1 }, tabular]}>
                  {needsCorrection ? previewQuery.data.prompt.replace("(your corrected fact)", correction || "(your corrected fact)") : previewQuery.data.prompt}
                </Text>
              ) : null}
            </View>

            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Muted theme={theme}>
                {provider.label} · {model.label}
                {thinking ? ` · ${model.thinking.find((t) => t.id === thinking)?.label ?? thinking}` : ""}
                {mode ? ` · ${mode.label}` : ""}
              </Muted>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Button theme={theme} variant="quiet" label="Cancel" onPress={onClose} />
                <Button
                  theme={theme}
                  variant="primary"
                  label="Start agent"
                  icon="Play"
                  busy={mutation.isPending}
                  disabled={needsCorrection && correction.trim().length < 8}
                  onPress={() => mutation.mutate()}
                />
              </View>
            </View>
          </View>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}
