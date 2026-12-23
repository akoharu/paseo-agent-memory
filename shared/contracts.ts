import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { SyncDevices } from "./devices";

// ---------- Notes and graph ----------

export const NoteKind = z.enum(["memory", "work", "brain", "reference", "project"]);
export type NoteKind = z.infer<typeof NoteKind>;

export const Confidence = z.enum(["verified", "inferred", "unverified", "unknown"]);
export type Confidence = z.infer<typeof Confidence>;

/** A problem flag on a note. Each one maps to a health check. */
export const NoteFlag = z.enum(["inferred", "superseded", "orphan", "no-project", "inbox"]);
export type NoteFlag = z.infer<typeof NoteFlag>;

export const GraphNode = z.object({
  id: z.string(), // vault-relative path, or "project:<id>" for a project hub
  title: z.string(),
  kind: NoteKind,
  projects: z.array(z.string()),
  confidence: Confidence,
  date: z.string(), // YYYY-MM-DD or ""
  modifiedAt: z.number(), // file mtime in ms, 0 for project hubs
  degree: z.number(),
  flags: z.array(NoteFlag),
  x: z.number(), // layout space, roughly -1000..1000
  y: z.number(),
});
export type GraphNode = z.infer<typeof GraphNode>;

export const EdgeKind = z.enum(["link", "supersedes", "project"]);
export type EdgeKind = z.infer<typeof EdgeKind>;

/** Edges are index pairs into `nodes` to keep the payload small. */
export const GraphEdge = z.tuple([z.number(), z.number(), EdgeKind]);
export type GraphEdge = z.infer<typeof GraphEdge>;

export const ProjectSummary = z.object({
  id: z.string(),
  notes: z.number(),
  memories: z.number(),
  work: z.number(),
  inferred: z.number(),
  /** om calls per day for the last 14 days, oldest first. */
  activity: z.array(z.number()),
});
export type ProjectSummary = z.infer<typeof ProjectSummary>;

export const graphRpc = defineRpc({
  name: "graph.get",
  /** refresh: read the vault again now (skip the short cache). force: also redo the layout from scratch. */
  input: z.object({ force: z.boolean().optional(), refresh: z.boolean().optional() }),
  output: z.object({
    vaultPath: z.string(),
    builtAt: z.string(),
    nodes: z.array(GraphNode),
    edges: z.array(GraphEdge),
    projects: z.array(ProjectSummary),
  }),
});

export const noteRpc = defineRpc({
  name: "note.get",
  input: z.object({ id: z.string() }),
  output: z.object({
    id: z.string(),
    title: z.string(),
    kind: NoteKind,
    frontmatter: z.record(z.string(), z.string()),
    body: z.string(),
    linksOut: z.array(z.object({ id: z.string(), title: z.string() })),
    linksIn: z.array(z.object({ id: z.string(), title: z.string() })),
    supersededBy: z.string().nullable(),
    modifiedAt: z.string(),
  }),
});

// ---------- Health ----------

export const HealthCheck = z.object({
  id: z.string(),
  label: z.string(),
  count: z.number(),
  level: z.enum(["ok", "info", "warn", "error"]),
  /** One plain sentence: what this means and what to do next. */
  hint: z.string(),
  /** Note flag that selects the notes behind this check, if any. */
  flag: NoteFlag.nullable(),
  /** Action the client can offer. */
  action: z
    .enum(["process-inbox", "review-inferred", "link-orphans", "fix-identity", "set-projects", "create-project-folders", "run-sync", "open-settings", "open-general-settings"])
    .nullable(),
  /** Extra detail lines, such as unknown project ids. */
  details: z.array(z.string()),
});
export type HealthCheck = z.infer<typeof HealthCheck>;

export const ActivityDay = z.object({
  day: z.string(),
  recall: z.number(),
  search: z.number(),
  remember: z.number(),
  recordWork: z.number(),
  refused: z.number(),
});
export type ActivityDay = z.infer<typeof ActivityDay>;

export const overviewRpc = defineRpc({
  name: "overview.get",
  input: z.object({}),
  output: z.object({
    vaultPath: z.string(),
    totals: z.object({
      memories: z.number(),
      work: z.number(),
      links: z.number(),
      projects: z.number(),
      omCalls: z.number(),
    }),
    checks: z.array(HealthCheck),
    /** Last 30 days of om calls, oldest first. */
    activity: z.array(ActivityDay),
    topCallers: z.array(z.object({ caller: z.string(), calls: z.number(), known: z.boolean() })),
  }),
});

// ---------- Sync ----------

export const SyncTime = z.object({ hour: z.number().int().min(0).max(23), minute: z.number().int().min(0).max(59) });
export type SyncTime = z.infer<typeof SyncTime>;

export const SyncRun = z.object({
  startedAt: z.string(),
  ok: z.boolean(),
  lines: z.array(z.string()),
  commit: z.string().nullable(),
  summary: z.string(),
});
export type SyncRun = z.infer<typeof SyncRun>;

/** What starts the sync on this device. */
export const Scheduler = z.enum(["launchd", "cron", "none"]);
export type Scheduler = z.infer<typeof Scheduler>;

export const syncStatusRpc = defineRpc({
  name: "sync.status",
  input: z.object({}),
  output: z.object({
    supported: z.boolean(), // launchd (macOS) or cron (Linux) exists
    scheduler: Scheduler,
    label: z.string(),
    plistPath: z.string(),
    installed: z.boolean(),
    loaded: z.boolean(),
    running: z.boolean(),
    lastExitCode: z.number().nullable(),
    times: z.array(SyncTime),
    scriptPath: z.string(),
    scriptExists: z.boolean(),
    logPath: z.string(),
    runs: z.array(SyncRun), // newest first
    git: z.object({
      branch: z.string(),
      uncommitted: z.number(),
      unpushed: z.number(),
      lastCommit: z.string(),
      lastCommitAt: z.string(),
      remote: z.string(),
    }),
    problem: z.string().nullable(),
  }),
});

export const syncScheduleRpc = defineRpc({
  name: "sync.schedule",
  input: z.object({ enabled: z.boolean(), times: z.array(SyncTime).max(24) }),
  output: z.object({ ok: z.boolean(), message: z.string() }),
});

export const syncRunNowRpc = defineRpc({
  name: "sync.run-now",
  input: z.object({}),
  output: z.object({ ok: z.boolean(), message: z.string() }),
});

// ---------- Project registry (om-projects.json) ----------

export const registryRpc = defineRpc({
  name: "registry.get",
  input: z.object({}),
  output: z.object({
    /** False when the vault's om uses folder names (stock obsidian-mind) and has no om-projects.json. */
    supported: z.boolean(),
    path: z.string(),
    remotes: z.array(z.object({ remote: z.string(), project: z.string() })),
    /** Caller ids seen in the audit log that are not a registered project. */
    unknownCallers: z.array(z.object({ caller: z.string(), calls: z.number(), lastSeen: z.string() })),
  }),
});

export const registrySaveRpc = defineRpc({
  name: "registry.save",
  input: z.object({ remotes: z.array(z.object({ remote: z.string().min(3), project: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/) })) }),
  output: z.object({ ok: z.boolean(), message: z.string() }),
});

// ---------- Setup and om ----------

export const setupRpc = defineRpc({
  name: "setup.detect",
  input: z.object({}),
  output: z.object({
    vaultPath: z.string(),
    vaultOk: z.boolean(),
    candidates: z.array(z.string()),
    nodePath: z.string(),
    nodeVersion: z.string(),
    launchdCandidates: z.array(z.string()),
    problem: z.string().nullable(),
  }),
});

export const searchRpc = defineRpc({
  name: "notes.search",
  input: z.object({ query: z.string(), limit: z.number().int().min(1).max(200).optional() }),
  output: z.object({
    hits: z.array(z.object({ id: z.string(), title: z.string(), snippet: z.string(), score: z.number() })),
  }),
});

export const omHealthRpc = defineRpc({
  name: "om.health",
  input: z.object({}),
  output: z.object({ ok: z.boolean(), text: z.string() }),
});

export const omSearchRpc = defineRpc({
  name: "om.search",
  input: z.object({ query: z.string().min(1), limit: z.number().int().min(1).max(30).optional() }),
  output: z.object({ ok: z.boolean(), text: z.string() }),
});

// ---------- Actions ----------

export const AgentTask = z.enum(["process-inbox", "review-inferred", "link-orphans", "set-projects", "correct-note", "vault-audit"]);
export type AgentTask = z.infer<typeof AgentTask>;

const AgentTaskInput = z.object({ task: AgentTask, noteId: z.string().optional(), correction: z.string().max(2000).optional() });

export const agentPreviewRpc = defineRpc({
  name: "agent.preview",
  input: AgentTaskInput,
  output: z.object({ title: z.string(), prompt: z.string(), cwd: z.string() }),
});

export const agentStartRpc = defineRpc({
  name: "agent.start",
  input: AgentTaskInput.extend({
    /** "provider/model". Empty: the saved setting, then the provider default model. */
    provider: z.string().optional(),
    modeId: z.string().optional(),
    thinkingOptionId: z.string().optional(),
  }),
  output: z.object({ agentId: z.string(), workspaceId: z.string(), title: z.string(), provider: z.string() }),
});

export const projectFoldersRpc = defineRpc({
  name: "projects.create-folders",
  input: z.object({}),
  output: z.object({ ok: z.boolean(), message: z.string(), created: z.array(z.string()) }),
});

// ---------- Plugin-owned sync (GitHub backup) ----------

export const githubStatusRpc = defineRpc({
  name: "github.status",
  input: z.object({}),
  output: z.object({
    ghFound: z.boolean(),
    accounts: z.array(z.object({ login: z.string(), active: z.boolean() })),
    vaultBranch: z.string(),
    vaultRemotes: z.array(z.string()),
    canImport: z.boolean(),
    canIndex: z.boolean(),
    pluginLabel: z.string(),
    pluginInstalled: z.boolean(),
    /** Other launchd jobs or cron lines that also sync the vault (for example a script you wrote before). */
    otherJobs: z.array(z.object({ label: z.string(), name: z.string(), loaded: z.boolean() })),
    scheduler: Scheduler,
    guardOn: z.boolean(),
    canMergeDriver: z.boolean(),
    mergeDriverOn: z.boolean(),
    suggestedBranch: z.string(),
  }),
});

export const githubReposRpc = defineRpc({
  name: "github.repos",
  input: z.object({ account: z.string().min(1) }),
  output: z.object({
    repos: z.array(z.object({ nameWithOwner: z.string(), private: z.boolean(), updatedAt: z.string(), description: z.string() })),
  }),
});

export const githubCreateRepoRpc = defineRpc({
  name: "github.create-repo",
  input: z.object({ account: z.string().min(1), name: z.string().regex(/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)?$/) }),
  output: z.object({ repo: z.string() }),
});

export const githubTestRpc = defineRpc({
  name: "github.test",
  input: z.object({ account: z.string().min(1), repo: z.string().min(3), branch: z.string() }),
  output: z.object({ ok: z.boolean(), message: z.string(), branches: z.array(z.string()) }),
});

export const syncApplyRpc = defineRpc({
  name: "sync.apply",
  input: z.object({
    account: z.string(),
    repo: z.string(),
    branch: z.string(),
    steps: z.object({ importClaude: z.boolean(), refreshIndex: z.boolean(), push: z.boolean() }),
    times: z.array(SyncTime).max(24),
    enabled: z.boolean(),
    devices: SyncDevices,
    embedPreload: z.string(),
    /** Turn off these other jobs, so the vault does not sync twice. */
    disableJobs: z.array(z.string()),
  }),
  output: z.object({ ok: z.boolean(), message: z.string() }),
});

export const syncJobToggleRpc = defineRpc({
  name: "sync.job-toggle",
  input: z.object({ label: z.string().min(3), enabled: z.boolean() }),
  output: z.object({ ok: z.boolean(), message: z.string() }),
});

export const sampleVaultRpc = defineRpc({
  name: "setup.sample-vault",
  input: z.object({}),
  /** Absolute path of a fictional sample vault the plugin built in its data folder. */
  output: z.object({ path: z.string() }),
});

// ---------- Proposed memories (agents in the vault cannot call om remember) ----------

export const ProposalSchema = z.object({
  title: z.string().min(3).max(300),
  body: z.string().min(3).max(8000),
  confidence: z.enum(["verified", "inferred", "unverified"]),
  verification: z.string().max(1000).optional(),
  scope: z.enum(["general", "platform", "project"]),
  generality: z.string().max(1000).optional(),
  projects: z.array(z.string()).optional(),
  platforms: z.array(z.string()).optional(),
  links: z.array(z.string()).optional(),
  supersedes: z.array(z.string()).optional(),
});
export type Proposal = z.infer<typeof ProposalSchema>;

export const ProposalStatus = z.enum(["new", "saved", "duplicate", "failed", "skipped"]);

export const proposalsListRpc = defineRpc({
  name: "proposals.list",
  input: z.object({}),
  output: z.object({
    batches: z.array(
      z.object({
        id: z.string(),
        task: z.string(),
        createdAt: z.string(),
        invalidLines: z.number(),
        items: z.array(ProposalSchema.extend({ index: z.number(), status: ProposalStatus, message: z.string().nullable() })),
      }),
    ),
  }),
});

export const proposalsSaveRpc = defineRpc({
  name: "proposals.save",
  input: z.object({ id: z.string(), indexes: z.array(z.number().int().min(0)).min(1).max(100) }),
  output: z.object({ results: z.array(z.object({ index: z.number(), status: ProposalStatus, message: z.string() })) }),
});

export const proposalsEditRpc = defineRpc({
  name: "proposals.edit",
  input: z.object({ id: z.string(), index: z.number().int().min(0), item: ProposalSchema }),
  output: z.object({ ok: z.boolean() }),
});

export const proposalsSkipRpc = defineRpc({
  name: "proposals.skip",
  input: z.object({ id: z.string(), indexes: z.array(z.number().int().min(0)).min(1).max(200), reason: z.string().max(300) }),
  output: z.object({ ok: z.boolean() }),
});

export const proposalsArchiveRpc = defineRpc({
  name: "proposals.archive",
  input: z.object({ id: z.string() }),
  output: z.object({ ok: z.boolean() }),
});

// ---------- Search (qmd models) ----------

/**
 * What om search does on this device.
 * - no-qmd: the vault has no QMD package; om finds notes by keyword only.
 * - needs-models: QMD is on but a model file is missing, so every om session would download it and wait.
 * - downloading: QMD is parked while the plugin's one download process fetches the models.
 * - failed: QMD is parked and the last download failed.
 * - ready: QMD is on and both models are on disk.
 * - off: the user turned search off (QMD parked). Models stay on disk.
 */
export const SearchState = z.enum(["no-qmd", "needs-models", "downloading", "failed", "ready", "off"]);
export type SearchState = z.infer<typeof SearchState>;

export const SearchModel = z.object({
  role: z.enum(["embed", "rerank"]),
  uri: z.string(),
  /** File name in the qmd model folder. */
  file: z.string(),
  present: z.boolean(),
  /** Expected size in bytes; 0 when not known yet. */
  sizeBytes: z.number(),
});
export type SearchModel = z.infer<typeof SearchModel>;

export const SearchStatus = z.object({
  state: SearchState,
  /** QMD can be seen by om right now. */
  qmdOn: z.boolean(),
  models: z.array(SearchModel),
  progress: z
    .object({
      /** 0-based index into models of the file being fetched. */
      index: z.number(),
      doneBytes: z.number(),
      totalBytes: z.number(),
      /** "download" or "verify" (sha256 check). */
      phase: z.enum(["download", "verify"]),
      startedAt: z.string(),
    })
    .nullable(),
  error: z.string().nullable(),
  gpu: z.object({ found: z.boolean(), reason: z.string() }),
  lastRecall: z.object({ ms: z.number(), at: z.string() }).nullable(),
  /** The last timed recall took longer than SLOW_RECALL_MS. */
  slow: z.boolean(),
});
export type SearchStatus = z.infer<typeof SearchStatus>;

export const SLOW_RECALL_MS = 10_000;

/** Bytes still to download: the sizes of the models not on disk, or 0 when one of them is not known. */
export function downloadBytes(s: Pick<SearchStatus, "models">): number {
  const missing = s.models.filter((m) => !m.present);
  if (!missing.length || missing.some((m) => m.sizeBytes <= 0)) return 0;
  return missing.reduce((n, m) => n + m.sizeBytes, 0);
}

export const searchStatusRpc = defineRpc({
  name: "search.status",
  input: z.object({}),
  output: SearchStatus,
});

/** Park QMD, download the missing models in one background process, then turn QMD on again. */
export const searchDownloadRpc = defineRpc({
  name: "search.download",
  input: z.object({}),
  output: z.object({ ok: z.boolean(), message: z.string() }),
});

/** Turn search on (QMD visible to om) or off (QMD parked). On needs the models on disk. */
export const searchToggleRpc = defineRpc({
  name: "search.toggle",
  input: z.object({ on: z.boolean() }),
  output: z.object({ ok: z.boolean(), message: z.string() }),
});

/** Time one om recall with a query. Only when search is on and the models are on disk. */
export const searchTimeRecallRpc = defineRpc({
  name: "search.time-recall",
  input: z.object({}),
  output: z.object({ ok: z.boolean(), ms: z.number(), slow: z.boolean(), message: z.string() }),
});
