import { type RpcOutput } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { type Proposal, proposalsArchiveRpc, proposalsEditRpc, proposalsListRpc, proposalsSaveRpc, proposalsSkipRpc } from "../shared/contracts";
import { Button, errorText, Muted, relativeTime, StatusDot, type Theme } from "./kit";

type Batch = RpcOutput<typeof proposalsListRpc>["batches"][number];
type Item = Batch["items"][number];

const TASK_LABEL: Record<string, string> = {
  "process-inbox": "Inbox filing",
  "review-inferred": "Checking inferred facts",
  "set-projects": "Setting projects",
  "correct-note": "Correction",
  "link-orphans": "Connecting notes",
  "vault-audit": "Vault audit",
};

export function useProposals() {
  const list = useRpc(proposalsListRpc);
  return useQuery({ queryKey: ["proposals"], queryFn: () => list({}), refetchInterval: 30_000 });
}

/** Card on the report card when agents left proposed memories. */
export function ProposalsCard({ theme, onReview }: { theme: Theme; onReview(): void }) {
  const q = useProposals();
  const open = (q.data?.batches ?? []).flatMap((b) => b.items).filter((i) => i.status === "new" || i.status === "failed");
  if (!open.length) return null;
  const c = theme.colors;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 12, backgroundColor: c.surface1, borderWidth: 1, borderColor: c.accent }}>
      <Icon name="Inbox" size={18} color={c.accent} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: c.foreground, fontSize: 14, fontWeight: "600" }}>
          {open.length} proposed {open.length === 1 ? "memory waits" : "memories wait"} for your review
        </Text>
        <Muted theme={theme}>Agents in the vault cannot save memories themselves. Read them, edit if needed, and pick the ones to save through om.</Muted>
      </View>
      <Button theme={theme} variant="primary" label="Review" icon="ListChecks" onPress={onReview} />
    </View>
  );
}

/** Review sheet: one batch at a time, pick items, edit, save through om. */
export function ProposalsSheet({ theme, open, onClose }: { theme: Theme; open: boolean; onClose(): void }) {
  const c = theme.colors;
  const toast = useToast();
  const queryClient = useQueryClient();
  const q = useProposals();
  const save = useRpc(proposalsSaveRpc);
  const archive = useRpc(proposalsArchiveRpc);
  const skip = useRpc(proposalsSkipRpc);
  const skipMutation = useMutation({
    mutationFn: () => skip({ id: batch!.id, indexes: [...picked], reason: "Skipped in review." }),
    onSuccess: async () => {
      setPicked(new Set());
      await queryClient.invalidateQueries({ queryKey: ["proposals"] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const batches = q.data?.batches ?? [];
  const [batchId, setBatchId] = useState<string | null>(null);
  const batch = batches.find((b) => b.id === batchId) ?? batches[0];
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [editing, setEditing] = useState<number | null>(null);
  const [progress, setProgress] = useState<string | null>(null);

  // Nothing is picked when a batch opens: saving writes to memory, so the user chooses on purpose.
  useEffect(() => {
    setPicked(new Set());
  }, [batch?.id]);
  const openItems = (batch?.items ?? []).filter((i) => i.status === "new" || i.status === "failed");

  const counts = useMemo(() => {
    const m = { new: 0, saved: 0, duplicate: 0, failed: 0, skipped: 0 };
    for (const i of batch?.items ?? []) m[i.status]++;
    return m;
  }, [batch]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!batch) return { saved: 0, duplicate: 0, failed: 0 };
      const list = [...picked].sort((a, b) => a - b);
      const tally = { saved: 0, duplicate: 0, failed: 0 };
      // Small chunks: om checks each memory for near-duplicates, which takes a moment.
      for (let i = 0; i < list.length; i += 5) {
        setProgress(`Saving ${Math.min(i + 5, list.length)} of ${list.length}…`);
        const r = await save({ id: batch.id, indexes: list.slice(i, i + 5) });
        for (const x of r.results) if (x.status in tally) tally[x.status as keyof typeof tally]++;
        await queryClient.invalidateQueries({ queryKey: ["proposals"] });
      }
      return tally;
    },
    onSuccess: (t) => {
      setProgress(null);
      const parts = [`${t.saved} saved`, t.duplicate ? `${t.duplicate} already known` : "", t.failed ? `${t.failed} refused` : ""].filter(Boolean);
      (t.failed ? toast.error : (m: string) => toast.show(m, { variant: "success" }))(parts.join(", "));
      void queryClient.invalidateQueries({ queryKey: ["graph"] });
      void queryClient.invalidateQueries({ queryKey: ["overview"] });
    },
    onError: (e) => {
      setProgress(null);
      toast.error(errorText(e));
    },
  });
  const archiveMutation = useMutation({
    mutationFn: () => archive({ id: batch!.id }),
    onSuccess: () => {
      toast.show("Batch closed. Its file stays in the plugin's proposals/done folder.", { variant: "success" });
      setBatchId(null);
      void queryClient.invalidateQueries({ queryKey: ["proposals"] });
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const toggle = (i: number) => {
    const next = new Set(picked);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    setPicked(next);
  };

  return (
    <Modal title="Proposed memories" icon={<Icon name="ListChecks" size={18} color={c.foreground} />} open={open} onOpenChange={(o) => !o && onClose()}>
      <Modal.Content>
        {!batch ? <Muted theme={theme}>Nothing to review.</Muted> : null}
        {batch ? (
          <View style={{ gap: 14 }}>
            {batches.length > 1 ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {batches.map((b) => (
                  <Pressable
                    key={b.id}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: b.id === batch.id }}
                    onPress={() => setBatchId(b.id)}
                    style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, borderWidth: 1, borderColor: b.id === batch.id ? c.foreground : c.border }}
                  >
                    <Text style={{ color: c.foreground, fontSize: 12 }}>
                      {TASK_LABEL[b.task] ?? b.task} · {b.items.filter((i) => i.status === "new").length}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <Muted theme={theme} size={13}>
              {TASK_LABEL[batch.task] ?? batch.task}, {relativeTime(batch.createdAt)} · {counts.new} to review · {counts.saved} saved
              {counts.duplicate ? ` · ${counts.duplicate} already known` : ""}
              {counts.failed ? ` · ${counts.failed} refused` : ""}
              {batch.invalidLines ? ` · ${batch.invalidLines} unreadable lines skipped` : ""}
            </Muted>

            {[...batch.items].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.index - b.index).map((item) =>
              editing === item.index ? (
                <EditItem key={item.index} theme={theme} batchId={batch.id} item={item} onDone={() => setEditing(null)} />
              ) : (
                <ItemRow
                  key={item.index}
                  theme={theme}
                  item={item}
                  picked={picked.has(item.index)}
                  onToggle={() => toggle(item.index)}
                  onEdit={() => setEditing(item.index)}
                />
              ),
            )}

            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Button
                  theme={theme}
                  variant="quiet"
                  label={picked.size === openItems.length && openItems.length ? "Select none" : `Select all (${openItems.length})`}
                  disabled={!openItems.length}
                  onPress={() => setPicked(picked.size === openItems.length ? new Set() : new Set(openItems.map((i) => i.index)))}
                />
                <Button theme={theme} variant="quiet" label="Close this batch" icon="Archive" busy={archiveMutation.isPending} onPress={() => archiveMutation.mutate()} />
              </View>
              <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                {progress ? <Muted theme={theme}>{progress}</Muted> : null}
                <Button theme={theme} variant="quiet" label={`Skip ${picked.size || ""}`.trim()} icon="X" disabled={picked.size === 0} busy={skipMutation.isPending} onPress={() => skipMutation.mutate()} />
                <Button
                  theme={theme}
                  variant="primary"
                  label={picked.size ? `Save ${picked.size} through om` : "Pick memories to save"}
                  icon="Check"
                  disabled={picked.size === 0}
                  busy={saveMutation.isPending}
                  onPress={() => saveMutation.mutate()}
                />
              </View>
            </View>
          </View>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

/** Items that still need a decision come first. */
const STATUS_ORDER: Record<Item["status"], number> = { new: 0, failed: 1, duplicate: 2, skipped: 3, saved: 4 };

const STATUS_TEXT: Record<Item["status"], string> = {
  new: "",
  saved: "Saved",
  duplicate: "Already known",
  failed: "Refused",
  skipped: "Skipped",
};

function ItemRow({ theme, item, picked, onToggle, onEdit }: { theme: Theme; item: Item; picked: boolean; onToggle(): void; onEdit(): void }) {
  const c = theme.colors;
  const [open, setOpen] = useState(false);
  const done = item.status === "saved" || item.status === "duplicate" || item.status === "skipped";
  const tone = item.status === "saved" ? c.statusSuccess : item.status === "failed" ? c.statusDanger : item.status === "duplicate" ? c.foregroundMuted : c.accent;
  const reach = item.scope === "project" ? item.projects?.join(", ") || "no project" : item.scope === "platform" ? `platform: ${item.platforms?.join(", ") || "?"}` : "general";
  return (
    <View style={{ flexDirection: "row", gap: 10, padding: 12, borderRadius: 10, backgroundColor: c.surface1, borderWidth: 1, borderColor: c.border, opacity: done ? 0.6 : 1 }}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: picked, disabled: done }}
        aria-checked={done ? true : picked}
        accessibilityLabel={`Save "${item.title}"`}
        disabled={done}
        onPress={onToggle}
        style={{ paddingTop: 2 }}
      >
        <Icon name={done ? "CircleCheck" : picked ? "SquareCheck" : "Square"} size={18} color={done ? tone : picked ? c.accent : c.foregroundMuted} />
      </Pressable>
      <View style={{ flex: 1, gap: 4 }}>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)}>
          <Text style={{ color: c.foreground, fontSize: 13, fontWeight: "600" }}>{item.title}</Text>
        </Pressable>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <Muted theme={theme}>{reach}</Muted>
          <StatusDot color={item.confidence === "verified" ? c.statusSuccess : c.statusWarning} size={6} />
          <Muted theme={theme}>{item.confidence}</Muted>
          {item.supersedes?.length ? <Muted theme={theme}>· replaces {item.supersedes.length}</Muted> : null}
          {STATUS_TEXT[item.status] ? <Text style={{ color: tone, fontSize: 12, fontWeight: "600" }}>{STATUS_TEXT[item.status]}</Text> : null}
        </View>
        {open ? (
          <View style={{ gap: 6, marginTop: 4 }}>
            <Text selectable style={{ color: c.foreground, fontSize: 13, lineHeight: 19 }}>
              {item.body}
            </Text>
            {item.verification ? <Muted theme={theme}>How it is known: {item.verification}</Muted> : null}
            {item.supersedes?.length ? <Muted theme={theme}>Replaces: {item.supersedes.join("; ")}</Muted> : null}
          </View>
        ) : (
          <Muted theme={theme} lines={2}>
            {item.body}
          </Muted>
        )}
        {item.message && item.status !== "saved" ? <Text style={{ color: tone, fontSize: 12 }}>{item.message}</Text> : null}
      </View>
      {!done ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${item.title}`} onPress={onEdit} style={{ padding: 4 }}>
          <Icon name="Pencil" size={15} color={c.foregroundMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

function EditItem({ theme, batchId, item, onDone }: { theme: Theme; batchId: string; item: Item; onDone(): void }) {
  const c = theme.colors;
  const toast = useToast();
  const queryClient = useQueryClient();
  const edit = useRpc(proposalsEditRpc);
  const [title, setTitle] = useState(item.title);
  const [body, setBody] = useState(item.body);
  const [projects, setProjects] = useState((item.projects ?? []).join(", "));
  const [scope, setScope] = useState<Proposal["scope"]>(item.scope);
  const [confidence, setConfidence] = useState<Proposal["confidence"]>(item.confidence);
  const [generality, setGenerality] = useState(item.generality ?? "");
  const [platforms, setPlatforms] = useState((item.platforms ?? []).join(", "));
  const mutation = useMutation({
    mutationFn: () => {
      const { index: _i, status: _s, message: _m, ...rest } = item;
      const list = projects.split(",").map((p) => p.trim()).filter(Boolean);
      const plats = platforms.split(",").map((p) => p.trim()).filter(Boolean);
      return edit({
        id: batchId,
        index: item.index,
        item: {
          ...rest,
          title: title.trim(),
          body: body.trim(),
          scope,
          confidence,
          projects: scope === "project" ? list : undefined,
          platforms: scope === "platform" ? plats : undefined,
          generality: scope === "general" && generality.trim() ? generality.trim() : undefined,
        },
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["proposals"] });
      onDone();
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const input = { borderRadius: 8, borderWidth: 1, borderColor: c.border, color: c.foreground, backgroundColor: c.surface0, fontSize: 13, paddingHorizontal: 10 } as const;
  const choice = <T extends string>(value: T, current: T, set: (v: T) => void) => (
    <Pressable key={value} accessibilityRole="radio" accessibilityState={{ checked: value === current }} onPress={() => set(value)} style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, borderWidth: 1, borderColor: value === current ? c.foreground : c.border }}>
      <Text style={{ color: c.foreground, fontSize: 12 }}>{value}</Text>
    </Pressable>
  );
  return (
    <View style={{ gap: 8, padding: 12, borderRadius: 10, backgroundColor: c.surface1, borderWidth: 2, borderColor: c.accent }}>
      <TextInput value={title} onChangeText={setTitle} accessibilityLabel="Title" style={[input, { height: 34, fontWeight: "600" }]} />
      <TextInput value={body} onChangeText={setBody} multiline accessibilityLabel="Body" style={[input, { minHeight: 110, paddingVertical: 8, textAlignVertical: "top" }]} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
        <Muted theme={theme}>Scope</Muted>
        {(["project", "platform", "general"] as const).map((v) => choice(v, scope, setScope))}
        <Muted theme={theme}>Confidence</Muted>
        {(["verified", "inferred", "unverified"] as const).map((v) => choice(v, confidence, setConfidence))}
      </View>
      {scope === "project" ? <TextInput value={projects} onChangeText={setProjects} placeholder="project ids, comma separated" placeholderTextColor={c.foregroundMuted} accessibilityLabel="Projects" style={[input, { height: 34 }]} /> : null}
      {scope === "platform" ? <TextInput value={platforms} onChangeText={setPlatforms} placeholder="platforms, for example laravel, ios" placeholderTextColor={c.foregroundMuted} accessibilityLabel="Platforms" style={[input, { height: 34 }]} /> : null}
      {scope === "general" ? <TextInput value={generality} onChangeText={setGenerality} placeholder="Why this helps any project (om asks for this)" placeholderTextColor={c.foregroundMuted} accessibilityLabel="Generality" style={[input, { height: 34 }]} /> : null}
      {body.trim().length < 40 ? <Text style={{ color: c.statusWarning, fontSize: 12 }}>om needs a body of at least 40 characters.</Text> : null}
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <Button theme={theme} variant="quiet" label="Cancel" onPress={onDone} />
        <Button theme={theme} variant="primary" label="Keep changes" busy={mutation.isPending} disabled={title.trim().length < 3 || body.trim().length < 3} onPress={() => mutation.mutate()} />
      </View>
    </View>
  );
}
