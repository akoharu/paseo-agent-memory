import { useRpc } from "@getpaseo/plugin/client";
import { Icon, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import { type Scheduler, syncScheduleRpc, type SyncTime } from "../shared/contracts";
import { Button, Chip, clock, Muted, tabular, type Theme } from "./kit";

const PRESETS: Array<{ label: string; times: SyncTime[] }> = [
  { label: "Every hour", times: Array.from({ length: 24 }, (_, hour) => ({ hour, minute: 0 })) },
  { label: "Once a day", times: [{ hour: 18, minute: 0 }] },
  { label: "Twice a day", times: [{ hour: 12, minute: 0 }, { hour: 18, minute: 0 }] },
  { label: "Work hours, every 3 h", times: [9, 12, 15, 18].map((hour) => ({ hour, minute: 0 })) },
  { label: "Every 2 h", times: Array.from({ length: 12 }, (_, i) => ({ hour: i * 2, minute: 0 })) },
];

function parseClock(text: string): SyncTime | null {
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(text.trim());
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  return hour < 24 && minute < 60 ? { hour, minute } : null;
}

export const same = (a: SyncTime[], b: SyncTime[]) => a.length === b.length && a.every((t, i) => t.hour === b[i]!.hour && t.minute === b[i]!.minute);
export const sortTimes = (t: SyncTime[]) => [...new Map(t.map((x) => [x.hour * 60 + x.minute, x])).values()].sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute));

export function scheduleHint(s: Scheduler): string {
  return s === "cron"
    ? "cron runs the script at these times, also when Paseo is closed. If the device is off at that time, that run is skipped."
    : "macOS runs the script at these times, also when Paseo is closed. If the Mac sleeps, it runs once on wake.";
}

/** Edit the run times. Saving rewrites the launchd job or the crontab block. */
export function ScheduleEditor({
  theme,
  initialTimes,
  initialEnabled,
  scheduler,
  disabledReason,
  onSaved,
}: {
  theme: Theme;
  initialTimes: SyncTime[];
  initialEnabled: boolean;
  scheduler: Scheduler;
  disabledReason: string | null;
  onSaved?(): void;
}) {
  const save = useRpc(syncScheduleRpc);
  const toast = useToast();
  const queryClient = useQueryClient();
  const [times, setTimes] = useState<SyncTime[]>(sortTimes(initialTimes));
  const [enabled, setEnabled] = useState(initialEnabled);

  const mutation = useMutation({
    mutationFn: () => save({ enabled, times }),
    onSuccess: (r) => {
      if (r.ok) {
        toast.show(r.message, { variant: "success" });
        void queryClient.invalidateQueries({ queryKey: ["sync"] });
        onSaved?.();
      } else {
        toast.error(r.message);
      }
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : String(e)),
  });

  const changed = enabled !== initialEnabled || !same(times, sortTimes(initialTimes));
  const c = theme.colors;

  return (
    <View style={{ gap: 16 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: c.foreground, fontSize: 14, fontWeight: "600" }}>Run sync on a schedule</Text>
          <Muted theme={theme}>{scheduleHint(scheduler)}</Muted>
        </View>
        <Switch value={enabled} onValueChange={setEnabled} accessibilityLabel="Run sync on a schedule" disabled={!!disabledReason} />
      </View>

      <TimesPicker theme={theme} times={times} onChange={setTimes} />

      {disabledReason ? (
        <Text style={{ color: c.statusWarning, fontSize: 13 }}>{disabledReason}</Text>
      ) : (
        <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
          <Button theme={theme} variant="primary" label="Save schedule" icon="Check" disabled={!changed} busy={mutation.isPending} onPress={() => mutation.mutate()} />
        </View>
      )}
    </View>
  );
}

/** Presets, the chosen times as removable chips, and an input to add one. */
export function TimesPicker({ theme, times, onChange }: { theme: Theme; times: SyncTime[]; onChange(times: SyncTime[]): void }) {
  const c = theme.colors;
  const [draft, setDraft] = useState("");
  const draftTime = parseClock(draft);
  const setTimes = (t: SyncTime[]) => onChange(sortTimes(t));
  return (
    <>
      <View style={{ gap: 8 }}>
        <Text style={{ color: c.foreground, fontSize: 13, fontWeight: "600" }}>Quick choices</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {PRESETS.map((p) => (
            <Chip key={p.label} theme={theme} label={p.label} selected={same(sortTimes(p.times), times)} onPress={() => setTimes(p.times)} />
          ))}
        </View>
      </View>

      <View style={{ gap: 8 }}>
        <Text style={{ color: c.foreground, fontSize: 13, fontWeight: "600" }}>Run times ({times.length})</Text>
        {times.length === 0 ? <Muted theme={theme}>No times. The job runs only when you press Run now.</Muted> : null}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {times.map((t) => (
            <Pressable
              key={t.hour * 60 + t.minute}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${clock(t.hour, t.minute)}`}
              onPress={() => setTimes(times.filter((x) => x !== t))}
              style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 30, paddingHorizontal: 10, borderRadius: 8, backgroundColor: c.surface2 }}
            >
              <Text style={[{ color: c.foreground, fontSize: 13, fontWeight: "600" }, tabular]}>{clock(t.hour, t.minute)}</Text>
              <Icon name="X" size={12} color={c.foregroundMuted} />
            </Pressable>
          ))}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder="HH:MM"
            placeholderTextColor={c.foregroundMuted}
            accessibilityLabel="New run time, for example 09:30"
            onSubmitEditing={() => {
              if (draftTime) {
                setTimes(([...times, draftTime]));
                setDraft("");
              }
            }}
            style={[
              { width: 96, height: 32, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: c.border, color: c.foreground, backgroundColor: c.surface0, fontSize: 13 },
              tabular,
            ]}
          />
          <Button
            theme={theme}
            label="Add time"
            icon="Plus"
            disabled={!draftTime || times.length >= 24}
            onPress={() => {
              if (!draftTime) return;
              setTimes(([...times, draftTime]));
              setDraft("");
            }}
          />
        </View>
        {draft && !draftTime ? <Muted theme={theme}>Use 24-hour time, for example 09:30 or 18:00.</Muted> : null}
      </View>

    </>
  );
}
