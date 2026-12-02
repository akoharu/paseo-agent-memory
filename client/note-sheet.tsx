import { useRpc } from "@getpaseo/plugin/client";
import { copyText, Icon, Markdown, Modal, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { ActivityIndicator, Linking, Pressable, Text, View } from "react-native";
import { noteRpc } from "../shared/contracts";
import { Button, Muted, relativeTime, StatusDot, type Theme } from "./kit";

/** Drop the title heading and show [[wikilinks]] as plain text; the link list below the body is the way to follow them. */
function readableBody(body: string): string {
  return body.replace(/^\s*#\s+.+\n+/, "").replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_m, target: string, label?: string) => `*${(label ?? target).trim()}*`);
}

const KIND_LABEL = { memory: "Memory", work: "Work record", brain: "Brain note", reference: "Reference", project: "Project" } as const;

export function NoteSheet({
  theme,
  noteId,
  vaultName,
  colorOf,
  onClose,
  onOpenNote,
  onCorrect,
}: {
  theme: Theme;
  noteId: string | null;
  vaultName: string;
  colorOf(project: string): string;
  onClose(): void;
  onOpenNote(id: string): void;
  /** Start the correction flow for a memory (the parent opens the agent sheet). */
  onCorrect(noteId: string): void;
}) {
  const getNote = useRpc(noteRpc);
  const toast = useToast();
  const note = useQuery({ queryKey: ["note", noteId], queryFn: () => getNote({ id: noteId! }), enabled: !!noteId && !noteId.startsWith("project:") });
  const c = theme.colors;
  const n = note.data;
  const fm = n?.frontmatter ?? {};
  const projects = (fm.projects || fm.source_repo || fm.project || "").split(",").map((s) => s.trim()).filter(Boolean);

  return (
    <Modal title={n?.title ?? "Note"} icon={<Icon name="FileText" size={18} color={c.foreground} />} open={!!noteId} onOpenChange={(o) => !o && onClose()}>
      <Modal.Content>
        {note.isLoading ? <ActivityIndicator color={c.foregroundMuted} /> : null}
        {note.isError ? <Text style={{ color: c.statusDanger }}>{note.error instanceof Error ? note.error.message : "Could not read the note."}</Text> : null}
        {n ? (
          <View style={{ gap: 16 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <Meta theme={theme} label={KIND_LABEL[n.kind]} />
              {projects.map((p) => (
                <View key={p} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                  <StatusDot color={colorOf(p)} />
                  <Text style={{ color: c.foreground, fontSize: 12 }}>{p}</Text>
                </View>
              ))}
              {fm.confidence ? (
                <Meta theme={theme} label={fm.confidence} tone={fm.confidence === "verified" ? c.statusSuccess : c.statusWarning} />
              ) : null}
              {fm.scope ? <Meta theme={theme} label={`scope: ${fm.scope}`} /> : null}
              <Muted theme={theme}>
                {fm.date ? `Written ${fm.date} · ` : ""}changed {relativeTime(n.modifiedAt)}
              </Muted>
            </View>

            {n.supersededBy ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => onOpenNote(n.supersededBy!)}
                style={{ flexDirection: "row", gap: 8, alignItems: "center", padding: 10, borderRadius: 8, backgroundColor: c.surface2 }}
              >
                <Icon name="Replace" size={15} color={c.statusWarning} />
                <Text style={{ color: c.foreground, fontSize: 13, flex: 1 }}>A newer memory replaces this one. Open the newer one.</Text>
                <Icon name="ChevronRight" size={15} color={c.foregroundMuted} />
              </Pressable>
            ) : null}

            {fm.verification ? <Muted theme={theme}>How it is known: {fm.verification}</Muted> : null}

            <Markdown>{readableBody(n.body)}</Markdown>

            <LinkList theme={theme} title={`Links to (${n.linksOut.length})`} items={n.linksOut} onOpen={onOpenNote} />
            <LinkList theme={theme} title={`Linked from (${n.linksIn.length})`} items={n.linksIn} onOpen={onOpenNote} />

            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {n.kind === "memory" ? <Button theme={theme} label="Correct this" icon="PencilLine" onPress={() => onCorrect(n.id)} /> : null}
              <Button
                theme={theme}
                label="Open in Obsidian"
                icon="ExternalLink"
                onPress={() =>
                  void Linking.openURL(`obsidian://open?vault=${encodeURIComponent(vaultName)}&file=${encodeURIComponent(n.id.replace(/\.md$/, ""))}`).catch(() =>
                    toast.error("Obsidian did not open. Is it installed on this device?"),
                  )
                }
              />
              <Button
                theme={theme}
                label="Copy title"
                icon="Copy"
                onPress={() =>
                  void copyText(n.title)
                    .then(() => toast.show("Title copied", { variant: "success" }))
                    .catch(() => toast.error("Could not copy. Select the title and copy it."))
                }
              />
            </View>
            <Muted theme={theme}>{n.id}</Muted>
          </View>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

function Meta({ theme, label, tone }: { theme: Theme; label: string; tone?: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 8, height: 22, borderRadius: 6, backgroundColor: theme.colors.surface2 }}>
      {tone ? <StatusDot color={tone} size={6} /> : null}
      <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>{label}</Text>
    </View>
  );
}

function LinkList({ theme, title, items, onOpen }: { theme: Theme; title: string; items: Array<{ id: string; title: string }>; onOpen(id: string): void }) {
  if (items.length === 0) return null;
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>{title}</Text>
      {items.slice(0, 30).map((l) => (
        <Pressable
          key={l.id}
          accessibilityRole="link"
          onPress={() => onOpen(l.id)}
          style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 5, opacity: pressed ? 0.7 : 1 })}
        >
          <Icon name="CornerDownRight" size={13} color={theme.colors.foregroundMuted} />
          <Text style={{ color: theme.colors.foreground, fontSize: 13, flex: 1 }} numberOfLines={1}>
            {l.title}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
