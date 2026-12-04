import { openExternalUrl, useRpc, useSettings } from "@getpaseo/plugin/client";
import { Icon, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { sampleVaultRpc, setupRpc } from "../shared/contracts";
import { type MemorySettings, memorySettings } from "../shared/settings";
import { Button, errorText, Muted, type Theme } from "./kit";

const OBSIDIAN_MIND = "https://github.com/breferrari/obsidian-mind";

/** First run: no vault found. Point to one, pick a detected one, or try a sample vault. */
export function Onboarding({ theme, compact, problem }: { theme: Theme; compact: boolean; problem: string }) {
  const c = theme.colors;
  const toast = useToast();
  const queryClient = useQueryClient();
  const settings = useSettings(memorySettings);
  const detect = useRpc(setupRpc);
  const makeSample = useRpc(sampleVaultRpc);
  const setup = useQuery({ queryKey: ["setup"], queryFn: () => detect({}) });
  const [path, setPath] = useState("");

  const chooseVault = async (vaultPath: string) => {
    if (settings.status !== "ready") return;
    const ok = await settings.save({ ...(settings.values as MemorySettings), vaultPath }, settings.revision);
    if (!ok) return toast.error("Could not save the vault path.");
    await queryClient.invalidateQueries();
  };
  const sample = useMutation({
    mutationFn: () => makeSample({}),
    onSuccess: async (r) => {
      await chooseVault(r.path);
      toast.show("Sample vault ready. Switch to your own vault any time in settings.", { variant: "success" });
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const card = { gap: 10, padding: 16, borderRadius: 12, backgroundColor: c.surface1, borderWidth: 1, borderColor: c.border } as const;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.surface0 }} contentContainerStyle={{ padding: compact ? 16 : 32, gap: 16, maxWidth: 720, width: "100%", alignSelf: "center" }}>
      <View style={{ gap: 8 }}>
        <Icon name="BrainCircuit" size={32} color={c.foreground} />
        <Text style={{ color: c.foreground, fontSize: 22, fontWeight: "700" }}>Connect your agent memory</Text>
        <Muted theme={theme} size={14}>
          Agent memory shows the shared memory vault of your coding agents: an obsidian-mind vault that Claude Code and Codex read and write through its om MCP server.
        </Muted>
        <Text style={{ color: c.statusWarning, fontSize: 13 }}>{problem}</Text>
      </View>

      {setup.isLoading ? <ActivityIndicator color={c.foregroundMuted} /> : null}
      {setup.data?.candidates.length ? (
        <View style={card}>
          <Text style={{ color: c.foreground, fontSize: 14, fontWeight: "600" }}>Vaults found on this machine</Text>
          {setup.data.candidates.map((v) => (
            <Pressable
              key={v}
              accessibilityRole="button"
              onPress={() => void chooseVault(v)}
              style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 8, padding: 10, borderRadius: 8, backgroundColor: pressed ? c.surface2 : c.surface0 })}
            >
              <Icon name="FolderOpen" size={15} color={c.foregroundMuted} />
              <Text style={{ color: c.foreground, fontSize: 13, flex: 1 }}>{v}</Text>
              <Text style={{ color: c.accent, fontSize: 13, fontWeight: "600" }}>Use this vault</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      <View style={card}>
        <Text style={{ color: c.foreground, fontSize: 14, fontWeight: "600" }}>I have a vault</Text>
        <Muted theme={theme}>The folder that holds vault-manifest.json. Use ~ for your home folder.</Muted>
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <TextInput
            value={path}
            onChangeText={setPath}
            placeholder="~/Obsidian/my-vault"
            placeholderTextColor={c.foregroundMuted}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Vault path"
            style={{ flex: 1, height: 34, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: c.border, color: c.foreground, backgroundColor: c.surface0, fontSize: 13 }}
          />
          <Button theme={theme} variant="primary" label="Use vault" disabled={!path.trim()} onPress={() => void chooseVault(path.trim())} />
        </View>
      </View>

      <View style={card}>
        <Text style={{ color: c.foreground, fontSize: 14, fontWeight: "600" }}>No vault yet</Text>
        <Muted theme={theme}>
          Try the plugin with a sample vault: a fictional company with five projects, a few hundred memories, and a month of agent activity. Nothing leaves this machine.
        </Muted>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          <Button theme={theme} variant="primary" label="Try with a sample vault" icon="Sparkles" busy={sample.isPending} onPress={() => sample.mutate()} />
          <Button theme={theme} label="Set up obsidian-mind" icon="ExternalLink" onPress={() => void openExternalUrl(OBSIDIAN_MIND).catch(() => toast.error(OBSIDIAN_MIND))} />
        </View>
      </View>
    </ScrollView>
  );
}

/** Thin banner while the sample vault is in use. */
export function SampleBanner({ theme, onOpenSettings }: { theme: Theme; onOpenSettings(): void }) {
  const c = theme.colors;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 10, borderRadius: 10, backgroundColor: c.surface2 }}>
      <Icon name="Sparkles" size={15} color={c.foreground} />
      <Text style={{ color: c.foreground, fontSize: 13, flex: 1 }}>You are looking at the sample vault. Nothing here is real.</Text>
      <Button theme={theme} compact label="Use my vault" onPress={onOpenSettings} />
    </View>
  );
}
