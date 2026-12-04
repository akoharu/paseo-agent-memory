import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";

export type Theme = PluginHostProps["theme"];

export const tabular = { fontVariant: ["tabular-nums" as const] };

export function Button({
  theme,
  label,
  onPress,
  variant = "secondary",
  busy = false,
  disabled = false,
  icon,
  compact = false,
  block = false,
}: {
  theme: Theme;
  label: string;
  onPress(): void;
  variant?: "primary" | "secondary" | "quiet";
  busy?: boolean;
  disabled?: boolean;
  icon?: string;
  compact?: boolean;
  block?: boolean;
}) {
  const inactive = busy || disabled;
  const bg = variant === "primary" ? theme.colors.accent : variant === "secondary" ? theme.colors.surface2 : "transparent";
  const fg = variant === "primary" ? theme.colors.accentForeground : theme.colors.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inactive, busy }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        alignSelf: block ? "stretch" : "auto",
        gap: 6,
        minHeight: compact ? 28 : 32,
        paddingHorizontal: compact ? 8 : 12,
        borderRadius: 8,
        backgroundColor: bg,
        borderWidth: variant === "quiet" ? 1 : 0,
        borderColor: theme.colors.border,
        opacity: inactive ? 0.55 : pressed ? 0.8 : 1,
      })}
    >
      {busy ? <ActivityIndicator size="small" color={fg} /> : icon ? <Icon name={icon} size={14} color={fg} /> : null}
      <Text style={{ color: fg, fontSize: 13, fontWeight: "600" }} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

export function IconButton({ theme, icon, label, onPress, active = false }: { theme: Theme; icon: string; label: string; onPress(): void; active?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 32,
        height: 32,
        borderRadius: 8,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: active ? theme.colors.accent : theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Icon name={icon} size={15} color={active ? theme.colors.accentForeground : theme.colors.foreground} />
    </Pressable>
  );
}

export function Chip({
  theme,
  label,
  selected,
  onPress,
  dot,
  count,
}: {
  theme: Theme;
  label: string;
  selected: boolean;
  onPress(): void;
  dot?: string;
  count?: number;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={count === undefined ? label : `${label}, ${count}`}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        height: 28,
        paddingHorizontal: 10,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: selected ? theme.colors.foreground : theme.colors.border,
        backgroundColor: selected ? theme.colors.surface2 : "transparent",
        opacity: pressed ? 0.8 : 1,
      })}
    >
      {dot ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} /> : null}
      <Text style={{ fontSize: 12, color: theme.colors.foreground, fontWeight: selected ? "600" : "400" }}>{label}</Text>
      {count !== undefined ? <Text style={[{ fontSize: 12, color: theme.colors.foregroundMuted }, tabular]}>{count}</Text> : null}
    </Pressable>
  );
}

export function SectionTitle({ theme, children, trailing }: { theme: Theme; children: ReactNode; trailing?: ReactNode }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, minHeight: 28 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>{children}</Text>
      {trailing}
    </View>
  );
}

export function Muted({ theme, children, size = 12, lines }: { theme: Theme; children: ReactNode; size?: number; lines?: number }) {
  return (
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: size, lineHeight: size * 1.4 }} numberOfLines={lines}>
      {children}
    </Text>
  );
}

export function StatusDot({ color, size = 8 }: { color: string; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />;
}

export function relativeTime(iso: string | number | null | undefined): string {
  if (!iso) return "never";
  const t = typeof iso === "number" ? iso : Date.parse(iso);
  if (!t || Number.isNaN(t)) return "never";
  const minutes = Math.round((Date.now() - t) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

export function clock(h: number, m: number): string {
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** The readable part of an error: drop the RPC transport prefix and trailing request details. */
export function errorText(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  return raw.replace(/^Request failed:\s*/i, "").replace(/\s*requestType=\S+.*$/s, "").trim() || raw;
}

/** Readable luminance check, so data colors can adapt to light and dark themes. */
export function isDark(hex: string): boolean {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex.trim());
  if (!m) return true;
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x!, 16) / 255);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! < 0.5;
}

/**
 * Project colors. The host theme has no categorical palette, so the plugin carries one
 * hue list and picks the lightness from the theme. A project color is never the only
 * signal: chips and lists always print the project name next to it.
 */
// Hues stay away from the host accent (green), warning (amber), and danger (red), so a project color never reads as a state.
const HUES = [212, 328, 268, 188, 28, 236, 300, 56, 345, 200];

export function projectColor(theme: Theme, index: number): string {
  const dark = isDark(theme.colors.surface0);
  const hue = HUES[index % HUES.length]!;
  const round = Math.floor(index / HUES.length);
  const l = dark ? 64 - round * 8 : 42 + round * 8;
  return `hsl(${hue}, ${dark ? 70 : 62}%, ${l}%)`;
}

export function levelColor(theme: Theme, level: "ok" | "info" | "warn" | "error"): string {
  switch (level) {
    case "ok":
      return theme.colors.statusSuccess;
    case "warn":
      return theme.colors.statusWarning;
    case "error":
      return theme.colors.statusDanger;
    default:
      return theme.colors.accent;
  }
}
