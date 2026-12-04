import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import type { Confidence, NoteFlag, NoteKind } from "../shared/contracts";

/** One markdown note in the vault, parsed. */
export interface Note {
  id: string; // vault-relative path with forward slashes
  title: string;
  kind: NoteKind;
  frontmatter: Record<string, string | string[]>;
  body: string;
  projects: string[];
  confidence: Confidence;
  date: string;
  scope: string;
  modifiedAt: number;
  rawLinks: string[]; // wikilink targets as written
  supersededByRaw: string | null;
}

export interface VaultIndex {
  root: string;
  layout: VaultLayout;
  notes: Note[];
  byId: Map<string, Note>;
  /** lowercased name, alias, or title -> note id */
  names: Map<string, string>;
  /** resolved link edges: [fromId, toId] (deduplicated, no self links) */
  links: Array<[string, string]>;
  supersedes: Array<[string, string]>; // [newId, oldId]
  linksOut: Map<string, Set<string>>;
  linksIn: Map<string, Set<string>>;
  supersededBy: Map<string, string>;
  signature: string;
}

/** Folder names the vault declares in vault-manifest.json (obsidian-mind keys), with the defaults. */
export interface VaultLayout {
  memoryRoot: string;
  inbox: string;
}

const SAFE_DIR = /^[\w.-]+$/;

export function readLayout(root: string): VaultLayout {
  let manifest: Record<string, unknown> = {};
  try {
    manifest = JSON.parse(readFileSync(join(root, "vault-manifest.json"), "utf8")) as Record<string, unknown>;
  } catch {
    /* no manifest: defaults */
  }
  const pick = (v: unknown, d: string) => (typeof v === "string" && SAFE_DIR.test(v) ? v : d);
  return { memoryRoot: pick(manifest.memory_root, "memories"), inbox: pick(manifest.mcp_inbox, "inbox") };
}

/** Folders scanned and the kind of note each holds. Order matters for the first match. */
const rootsFor = (layout: VaultLayout): Array<{ dir: string; kind: NoteKind; recursive: boolean }> => [
  { dir: layout.memoryRoot, kind: "memory", recursive: true },
  { dir: layout.inbox, kind: "work", recursive: false },
  { dir: "work", kind: "work", recursive: true },
  { dir: "projects", kind: "work", recursive: true },
  { dir: "brain", kind: "brain", recursive: false },
  { dir: "reference", kind: "reference", recursive: true },
];

const SKIP_FILES = new Set(["readme.md", "index.md"]);

function walk(dir: string, recursive: boolean, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (recursive) walk(p, recursive, out);
    } else if (e.isFile() && e.name.endsWith(".md") && !SKIP_FILES.has(e.name.toLowerCase())) {
      out.push(p);
    }
  }
}

function unquote(v: string): string {
  const t = v.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1).replace(/\\"/g, '"').replace(/''/g, "'");
  }
  return t;
}

/** Small YAML subset: scalars, inline arrays, and "- item" lists. Enough for obsidian-mind frontmatter. */
export function parseFrontmatter(text: string): { fm: Record<string, string | string[]>; body: string } {
  if (!text.startsWith("---")) return { fm: {}, body: text };
  const end = text.indexOf("\n---", 3);
  if (end < 0) return { fm: {}, body: text };
  const block = text.slice(text.indexOf("\n") + 1, end);
  const body = text.slice(text.indexOf("\n", end + 1) + 1);
  const fm: Record<string, string | string[]> = {};
  let listKey: string | null = null;
  for (const line of block.split("\n")) {
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && listKey) {
      const cur = fm[listKey];
      (Array.isArray(cur) ? cur : (fm[listKey] = [])).push(unquote(item[1]!));
      continue;
    }
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1]!;
    const val = kv[2]!.trim();
    listKey = null;
    if (val === "") {
      fm[key] = [];
      listKey = key;
    } else if (val.startsWith("[") && val.endsWith("]")) {
      const inner = val.slice(1, -1).trim();
      fm[key] = inner ? splitInline(inner).map(unquote).filter(Boolean) : [];
    } else {
      fm[key] = unquote(val);
    }
  }
  return { fm, body };
}

function splitInline(s: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q: string | null = null;
  for (const ch of s) {
    if (q) {
      cur += ch;
      if (ch === q) q = null;
    } else if (ch === '"' || ch === "'") {
      q = ch;
      cur += ch;
    } else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur);
  return out;
}

const asList = (v: string | string[] | undefined): string[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const asText = (v: string | string[] | undefined): string => (v === undefined ? "" : Array.isArray(v) ? v.join(", ") : v);

function stripCode(body: string): string {
  return body.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
}

function linkTarget(raw: string): string {
  return raw.split("|")[0]!.split("#")[0]!.trim();
}

export function buildIndex(root: string): VaultIndex {
  const files: Array<{ path: string; kind: NoteKind }> = [];
  const layout = readLayout(root);
  for (const r of rootsFor(layout)) {
    const found: string[] = [];
    walk(join(root, r.dir), r.recursive, found);
    for (const p of found) files.push({ path: p, kind: r.kind });
  }

  const notes: Note[] = [];
  const sig: string[] = [];
  for (const f of files) {
    const id = relative(root, f.path).split(sep).join("/");
    let text: string;
    let mtime: number;
    try {
      text = readFileSync(f.path, "utf8");
      mtime = statSync(f.path).mtimeMs;
    } catch {
      continue;
    }
    sig.push(id + ":" + Math.round(mtime));
    const { fm, body } = parseFrontmatter(text);
    const heading = /^#\s+(.+)$/m.exec(body)?.[1]?.trim();
    const aliases = asList(fm.aliases);
    const title = heading || aliases[0] || basename(f.path, ".md");
    const projects =
      f.kind === "memory"
        ? asList(fm.projects)
        : asList(fm.source_repo ?? fm.project ?? fm.projects ?? (id.startsWith("projects/") ? id.split("/")[1] : undefined));
    const conf = asText(fm.confidence);
    const confidence: Confidence =
      conf === "verified" || conf === "inferred" || conf === "unverified" ? conf : "unknown";
    const links: string[] = [];
    for (const m of stripCode(body).matchAll(/\[\[([^\]\n]+)\]\]/g)) {
      const t = linkTarget(m[1]!);
      if (t) links.push(t);
    }
    const supRaw = asText(fm.superseded_by);
    notes.push({
      id,
      title,
      kind: f.kind,
      frontmatter: fm,
      body,
      projects: projects.map((p) => p.trim()).filter(Boolean),
      confidence,
      date: asText(fm.date).slice(0, 10),
      scope: asText(fm.scope),
      modifiedAt: mtime,
      rawLinks: links,
      supersededByRaw: supRaw ? linkTarget(supRaw.replace(/^\[\[|\]\]$/g, "")) : null,
    });
  }

  const byId = new Map(notes.map((n) => [n.id, n]));
  const names = new Map<string, string>();
  const addName = (k: string, id: string) => {
    const key = k.trim().toLowerCase();
    if (key && !names.has(key)) names.set(key, id);
  };
  for (const n of notes) {
    addName(basename(n.id, ".md"), n.id);
    addName(n.title, n.id);
    for (const a of asList(n.frontmatter.aliases)) addName(a, n.id);
  }
  // Path-style links, such as [[memories/2026/10/x]].
  for (const n of notes) addName(n.id.replace(/\.md$/, ""), n.id);

  const resolve = (t: string): string | undefined => names.get(t.toLowerCase()) ?? names.get(t.toLowerCase().replace(/\.md$/, ""));

  const linkSet = new Set<string>();
  const links: Array<[string, string]> = [];
  const linksOut = new Map<string, Set<string>>();
  const linksIn = new Map<string, Set<string>>();
  for (const n of notes) {
    for (const raw of n.rawLinks) {
      const to = resolve(raw);
      if (!to || to === n.id) continue;
      const key = n.id + "\u0000" + to;
      if (linkSet.has(key)) continue;
      linkSet.add(key);
      links.push([n.id, to]);
      (linksOut.get(n.id) ?? linksOut.set(n.id, new Set()).get(n.id)!).add(to);
      (linksIn.get(to) ?? linksIn.set(to, new Set()).get(to)!).add(n.id);
    }
  }

  const supersedes: Array<[string, string]> = [];
  const supersededBy = new Map<string, string>();
  for (const n of notes) {
    if (!n.supersededByRaw) continue;
    const newer = resolve(n.supersededByRaw);
    supersededBy.set(n.id, newer ?? n.supersededByRaw);
    if (newer) supersedes.push([newer, n.id]);
  }

  return {
    root,
    layout,
    notes,
    byId,
    names,
    links,
    supersedes,
    linksOut,
    linksIn,
    supersededBy,
    signature: sig.sort().join("|"),
  };
}

export function flagsFor(index: VaultIndex, n: Note): NoteFlag[] {
  const flags: NoteFlag[] = [];
  const superseded = index.supersededBy.has(n.id);
  if (n.kind === "memory") {
    if (n.confidence === "inferred" && !superseded) flags.push("inferred");
    if (superseded) flags.push("superseded");
    const degree = (index.linksOut.get(n.id)?.size ?? 0) + (index.linksIn.get(n.id)?.size ?? 0);
    if (degree === 0 && !superseded) flags.push("orphan");
    if (n.projects.length === 0 && (n.scope === "project" || n.scope === "")) flags.push("no-project");
  }
  if (n.kind === "work" && n.id.startsWith(index.layout.inbox + "/")) flags.push("inbox");
  return flags;
}

export function frontmatterAsText(fm: Record<string, string | string[]>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(fm)) out[k] = asText(v);
  return out;
}

/** Plain text search over titles and bodies. Every word must match; title matches rank higher. */
export function searchNotes(index: VaultIndex, query: string, limit: number) {
  const words = query.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  if (words.length === 0) return [];
  const hits: Array<{ id: string; title: string; snippet: string; score: number }> = [];
  for (const n of index.notes) {
    const text = n.body.replace(/^\s*#\s+.+\n+/, "");
    const title = n.title.toLowerCase();
    const body = text.toLowerCase();
    let score = 0;
    let first = -1;
    let ok = true;
    for (const w of words) {
      const inTitle = title.includes(w);
      const at = body.indexOf(w);
      if (!inTitle && at < 0) {
        ok = false;
        break;
      }
      score += inTitle ? 5 : 1;
      if (at >= 0 && (first < 0 || at < first)) first = at;
    }
    if (!ok) continue;
    if (n.kind === "memory") score += 1;
    if (index.supersededBy.has(n.id)) score -= 2;
    const start = Math.max(0, first - 60);
    const snippet = first < 0 ? "" : (start > 0 ? "…" : "") + text.slice(start, start + 180).replace(/\s+/g, " ").trim() + "…";
    hits.push({ id: n.id, title: n.title, snippet, score });
  }
  return hits.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, limit);
}
