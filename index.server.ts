import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  proposalsArchiveRpc,
  proposalsEditRpc,
  proposalsListRpc,
  proposalsSaveRpc,
  proposalsSkipRpc,
  sampleVaultRpc,
  githubCreateRepoRpc,
  githubReposRpc,
  githubStatusRpc,
  githubTestRpc,
  syncApplyRpc,
  syncJobToggleRpc,
  agentPreviewRpc,
  agentStartRpc,
  graphRpc,
  projectFoldersRpc,
  noteRpc,
  omHealthRpc,
  omSearchRpc,
  overviewRpc,
  registryRpc,
  searchRpc,
  registrySaveRpc,
  setupRpc,
  syncRunNowRpc,
  syncScheduleRpc,
  syncStatusRpc,
  searchDownloadRpc,
  searchStatusRpc,
  searchTimeRecallRpc,
  searchToggleRpc,
  SLOW_RECALL_MS,
  type HealthCheck,
  type ProjectSummary,
} from "./shared/contracts";
import { memorySettings, type MemorySettings } from "./shared/settings";
import { activityByDay, activityByProject, readAudit, readRegistry, registryPath, registrySupported, writeRegistry } from "./server/audit";
import { buildGraph, type Graph } from "./server/graph";
import { callOm, OM_CALLER, openOm } from "./server/om";
import { findVaults, isVault, omRegistration, resolveNode, resolveVault } from "./server/setup";
import { makeDemoVault } from "./server/demo-vault";
import { archiveBatch, editItem, listBatches, newProposalsFile, proposalsDir, saveItems, skipItems } from "./server/proposals";
import { createRepo, dataDir, findGh, ghAccounts, listRepos, PLUGIN_LABEL, pluginLogPath, pluginScriptPath, testRepo, vaultCapabilities, writePluginScript } from "./server/plugin-sync";
import { checkDevices, deviceState, installGuard, installMergeDriver, removeGuard } from "./server/devices";
import { findVaultJobs, jobLoaded, jobName, jobScript, parseRuns, setJobEnabled, runNow, saveSchedule, scheduler, syncStatus, resolveLogPath, type SyncConfig } from "./server/sync";
import { buildIndex, flagsFor, frontmatterAsText, searchNotes, type VaultIndex } from "./server/vault";
import { cleanRemote, expandHome, run, tildify } from "./server/util";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { agentPrompt } from "./server/agents";
import { searchModels, searchStatus, searchStatusWithSizes, searchSummary, setSearch, startDownload, writeLastRecall } from "./server/search-models";

const DEFAULTS: MemorySettings = memorySettings.schema.parse({});

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(memorySettings);

  async function current(): Promise<MemorySettings> {
    const s = await settings.read();
    return s.status === "ready" ? (s.values as MemorySettings) : DEFAULTS;
  }

  async function vaultOrThrow(): Promise<string> {
    const v = resolveVault((await current()).vaultPath);
    if (!isVault(v)) throw new Error("No memory vault found. Set the vault path in Agent memory settings.");
    return v;
  }

  // ---------- index and graph cache ----------
  let cache: { vault: string; index: VaultIndex; graph: Graph; builtAt: string; checkedAt: number } | null = null;

  function load(vault: string, force = false, refresh = false) {
    const now = Date.now();
    if (cache && cache.vault === vault && !force && !refresh && now - cache.checkedAt < 5_000) return cache;
    const index = buildIndex(vault);
    if (cache && cache.vault === vault && cache.index.signature === index.signature && !force) {
      cache.checkedAt = now;
      return cache;
    }
    const previous = cache && cache.vault === vault ? new Map(cache.graph.nodes.map((n) => [n.id, { x: n.x, y: n.y }])) : undefined;
    const graph = buildGraph(index, force ? undefined : previous);
    cache = { vault, index, graph, builtAt: new Date().toISOString(), checkedAt: now };
    return cache;
  }

  async function syncConfig(vault: string): Promise<SyncConfig> {
    const s = (await current()).sync;
    if (s.mode === "plugin") return { vault, label: PLUGIN_LABEL, scriptPath: pluginScriptPath(), logPath: pluginLogPath(), pushBranch: s.devices.role === "device" ? s.devices.ownBranch : undefined };
    let label = s.launchdLabel;
    if (!label) label = (await findVaultJobs(vault)).filter((l) => l !== PLUGIN_LABEL)[0] ?? "";
    // No label at all: a new job for the user's own script.
    if (!label) label = "sh.paseo.agent-memory.custom-sync";
    const scriptPath = s.scriptPath || (await jobScript(label));
    return { vault, label, scriptPath, logPath: s.logPath };
  }

  /**
   * Project ids om uses for this vault: the registry when the vault has one, else the projects
   * notes name and the folder-name callers in the audit log (stock om identity).
   */
  function projectIds(vault: string, index: VaultIndex): string[] {
    if (registrySupported(vault)) {
      const ids = Object.values(readRegistry(vault).remotes);
      if (ids.length) return [...new Set(ids)];
    }
    const ids = new Set<string>();
    for (const n of index.notes) if (n.kind === "memory") for (const p of n.projects) ids.add(p);
    const skip = new Set(["unknown", OM_CALLER, basename(vault), "sample-vault"]);
    for (const r of readAudit(vault)) if (r.caller && !skip.has(r.caller)) ids.add(r.caller);
    return [...ids].filter((p) => /^[\w.-]+$/.test(p));
  }

  /** record_work files into projects/<id>/notes only when that folder exists; otherwise inbox/. */
  function missingProjectFolders(vault: string, projects: string[]): string[] {
    return [...new Set(projects)].filter((p) => !existsSync(join(vault, "projects", p)));
  }

  /** One line on the main screen while search needs the user: models missing, downloading, failed, or slow. */
  function searchCheck(vault: string): HealthCheck[] {
    let st;
    try {
      st = searchStatus(vault);
    } catch {
      return [];
    }
    const line = searchSummary(st);
    if (!line) return [];
    const label =
      st.state === "downloading"
        ? (line.match(/downloading \d+%/)?.[0] ?? "downloading").replace(/^d/, "Search models d")
        : st.state === "needs-models"
          ? "Search models missing"
          : st.state === "failed"
            ? "Search model download failed"
            : `Search is slow (recall ${((st.lastRecall?.ms ?? 0) / 1000).toFixed(0)} s)`;
    return [{
      id: "search",
      label,
      count: 1,
      level: st.state === "downloading" ? "info" : st.state === "failed" ? "error" : "warn",
      hint: line,
      flag: null,
      action: "open-general-settings",
      details: st.state === "needs-models" ? ["open Settings to download"] : [],
    }];
  }

  function routingCheck(vault: string, projects: string[], inbox: number): HealthCheck {
    const missing = missingProjectFolders(vault, projects);
    return {
      id: "routing",
      label: "Work records without a home",
      count: missing.length,
      level: missing.length && inbox ? "warn" : missing.length ? "info" : "ok",
      hint: missing.length
        ? "Projects have no folder yet, so om files work records here. Add the folders first."
        : "Every project has a folder for its work records.",
      flag: null,
      action: missing.length ? "create-project-folders" : null,
      details: missing.map((p) => `projects/${p}/`),
    };
  }

  /**
   * Paseo needs "provider/model". The setting may name only the provider ("claude"),
   * so take that provider's default model from the live provider snapshot.
   */
  async function resolveProvider(paseo: Parameters<Parameters<typeof server.handle>[1]>[1]["paseo"], setting: string): Promise<string> {
    if (setting.includes("/")) return setting;
    const snapshot = await paseo.providers.snapshot();
    const entry = snapshot.entries.find((e) => e.provider === setting);
    if (!entry) throw new Error(`Provider "${setting}" is not set up in Paseo. Change it in Agent memory settings.`);
    const status = String(entry.status);
    if (status === "unavailable" || status === "error") throw new Error(`Provider "${setting}" is not available (${status}).`);
    const full = (entry.models ?? []).filter((m) => m.isSelectable !== false);
    const compact = (snapshot.compactSnapshot?.entries ?? []).find((e) => e.provider === setting)?.models ?? [];
    const models: Array<{ id: string; isDefault?: boolean; isSelectable?: boolean }> = full.length ? full : compact.filter((m) => m.isSelectable !== false);
    const model = models.find((m) => m.isDefault) ?? models[0];
    if (!model) throw new Error(`Provider "${setting}" has no model to use. Set "provider/model" in Agent memory settings.`);
    return `${setting}/${model.id}`;
  }

  // ---------- RPCs ----------

  // ---------- proposed memories ----------

  server.handle(proposalsListRpc, async () => ({ batches: listBatches() }));

  server.handle(proposalsEditRpc, async ({ id, index, item }) => {
    editItem(id, index, item);
    return { ok: true };
  });

  server.handle(proposalsSkipRpc, async ({ id, indexes, reason }) => {
    skipItems(id, indexes, reason);
    return { ok: true };
  });

  server.handle(proposalsArchiveRpc, async ({ id }) => {
    archiveBatch(id);
    return { ok: true };
  });

  server.handle(proposalsSaveRpc, async ({ id, indexes }) => {
    const vault = await vaultOrThrow();
    const node = await resolveNode((await current()).nodePath);
    if (!node.path) throw new Error("Node 24 or newer was not found, so om cannot run.");
    // The plugin's om client sends no MCP roots, so om does not treat it as "inside the vault".
    const om = await openOm(vault, node.path);
    let results;
    try {
      results = await saveItems(id, indexes, (args) => om.call("remember", args, 90_000));
    } finally {
      om.close();
    }
    if (results.some((r) => r.status === "saved")) load(vault, false, true);
    return { results };
  });

  server.handle(sampleVaultRpc, async () => {
    const path = join(dataDir(), "sample-vault");
    makeDemoVault(path, { registry: false });
    return { path };
  });

  server.handle(setupRpc, async () => {
    const s = await current();
    const vault = resolveVault(s.vaultPath);
    const node = await resolveNode(s.nodePath);
    const ok = isVault(vault);
    return {
      vaultPath: vault ? tildify(vault) : "",
      vaultOk: ok,
      candidates: findVaults().map(tildify),
      nodePath: node.path ? tildify(node.path) : "",
      nodeVersion: node.version,
      launchdCandidates: ok ? await findVaultJobs(vault) : [],
      problem: !ok ? "No memory vault found. Set the vault path." : !node.path ? "Node 24 or newer was not found. om needs it." : null,
    };
  });

  server.handle(graphRpc, async ({ force, refresh }) => {
    const vault = await vaultOrThrow();
    const c = load(vault, force === true, refresh === true);
    const audit = readAudit(vault);
    const perProject = activityByProject(audit, 14);
    const counts = new Map<string, ProjectSummary>();
    for (const n of c.index.notes) {
      for (const p of n.projects) {
        const s = counts.get(p) ?? { id: p, notes: 0, memories: 0, work: 0, inferred: 0, activity: perProject.get(p) ?? new Array(14).fill(0) };
        s.notes++;
        if (n.kind === "memory") s.memories++;
        if (n.kind === "work") s.work++;
        if (n.kind === "memory" && n.confidence === "inferred") s.inferred++;
        counts.set(p, s);
      }
    }
    return {
      vaultPath: tildify(vault),
      builtAt: c.builtAt,
      nodes: c.graph.nodes,
      edges: c.graph.edges,
      projects: [...counts.values()].sort((a, b) => b.notes - a.notes),
    };
  });

  server.handle(noteRpc, async ({ id }) => {
    const vault = await vaultOrThrow();
    const c = load(vault);
    const n = c.index.byId.get(id);
    if (!n) throw new Error("This note no longer exists.");
    const ref = (x: string) => ({ id: x, title: c.index.byId.get(x)?.title ?? x });
    return {
      id: n.id,
      title: n.title,
      kind: n.kind,
      frontmatter: frontmatterAsText(n.frontmatter),
      body: n.body,
      linksOut: [...(c.index.linksOut.get(n.id) ?? [])].map(ref),
      linksIn: [...(c.index.linksIn.get(n.id) ?? [])].map(ref),
      supersededBy: c.index.supersededBy.get(n.id) ?? null,
      modifiedAt: new Date(n.modifiedAt).toISOString(),
    };
  });

  server.handle(overviewRpc, async () => {
    const vault = await vaultOrThrow();
    const c = load(vault);
    const audit = readAudit(vault);
    const registry = readRegistry(vault);
    const known = new Set(Object.values(registry.remotes));
    // Callers seen in the last 30 days, with the projects notes actually use counted as known too.
    for (const n of c.index.notes) for (const p of n.projects) known.add(p);
    const since = Date.now() - 30 * 86_400_000;
    const recent = audit.filter((r) => r.at.getTime() >= since);
    const callers = new Map<string, number>();
    for (const r of recent) callers.set(r.caller, (callers.get(r.caller) ?? 0) + 1);
    callers.delete(OM_CALLER);
    callers.delete("sample-vault"); // agents started in the plugin's own sample vault
    known.add(basename(vault)); // maintenance agents run in the vault itself
    const unknownCallers = [...callers.entries()].filter(([k]) => !known.has(k));

    const count = (flag: string) => c.index.notes.filter((n) => flagsFor(c.index, n).includes(flag as never)).length;
    const memories = c.index.notes.filter((n) => n.kind === "memory");
    const inbox = count("inbox");
    const inferred = count("inferred");
    const orphan = count("orphan");
    const noProject = count("no-project");
    const refused = recent.filter((r) => r.action === "refused");
    const refusedReasons = [...new Set(refused.map((r) => `${r.caller}: ${r.tool ?? "write"} refused (${r.reason ?? "no reason"})`))].slice(0, 5);

    const checks: HealthCheck[] = [
      {
        id: "inbox",
        label: "Inbox to file",
        count: inbox,
        level: inbox > 30 ? "warn" : inbox > 0 ? "info" : "ok",
        hint: inbox ? "Work records wait here. File them into their projects." : "The inbox is empty.",
        flag: "inbox",
        action: inbox ? "process-inbox" : null,
        details: [],
      },
      {
        id: "inferred",
        label: "Inferred facts",
        count: inferred,
        level: memories.length && inferred / memories.length > 0.4 ? "warn" : inferred ? "info" : "ok",
        hint: inferred ? "Reasoned, not checked. Check the newest ones first." : "Every memory is checked.",
        flag: "inferred",
        action: inferred ? "review-inferred" : null,
        details: [],
      },
      {
        id: "orphan",
        label: "No links",
        count: orphan,
        level: orphan > 50 ? "warn" : orphan ? "info" : "ok",
        hint: orphan ? "These memories link to nothing. Connect them to topics." : "Every memory links to another note.",
        flag: "orphan",
        action: orphan ? "link-orphans" : null,
        details: [],
      },
      ...(registrySupported(vault) ? [{
        id: "identity",
        label: "Unmatched repos",
        count: unknownCallers.length,
        level: unknownCallers.length ? "warn" : "ok",
        hint: unknownCallers.length
          ? "Repos missing from the project list. Add them so memories get the right project."
          : "Every agent is matched to a project.",
        flag: null,
        action: unknownCallers.length ? "fix-identity" : null,
        details: unknownCallers.map(([k, n]) => `${k} (${n} ${n === 1 ? "call" : "calls"})`),
      } satisfies HealthCheck] : []),
      routingCheck(vault, projectIds(vault, c.index), inbox),
      {
        id: "no-project",
        label: "Memories with no project",
        count: noProject,
        level: noProject ? "info" : "ok",
        hint: noProject ? "These are scoped to a project but name none, so no agent sees them." : "Every project memory names its project.",
        flag: "no-project",
        action: noProject ? "set-projects" : null,
        details: [],
      },
      ...searchCheck(vault),
      {
        id: "refused",
        label: "Refused writes (30 days)",
        count: refused.length,
        level: refused.length ? "warn" : "ok",
        hint: refused.length ? "om refused some writes. Usually an agent sent an empty body." : "No refused writes.",
        flag: null,
        action: null,
        details: refusedReasons,
      },
    ];

    return {
      vaultPath: tildify(vault),
      totals: {
        memories: memories.length,
        work: c.index.notes.filter((n) => n.kind === "work").length,
        links: c.index.links.length,
        projects: new Set(c.index.notes.flatMap((n) => n.projects)).size,
        omCalls: audit.length,
      },
      checks,
      activity: activityByDay(audit, 30),
      topCallers: [...callers.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([caller, calls]) => ({ caller, calls, known: known.has(caller) })),
    };
  });

  server.handle(syncStatusRpc, async () => {
    const vault = await vaultOrThrow();
    const s = await syncStatus(await syncConfig(vault));
    return { ...s, plistPath: tildify(s.plistPath), scriptPath: tildify(s.scriptPath), logPath: tildify(s.logPath) };
  });

  server.handle(syncScheduleRpc, async ({ enabled, times }) => {
    try {
      const vault = await vaultOrThrow();
      return { ok: true, message: await saveSchedule(await syncConfig(vault), enabled, times) };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  });

  server.handle(syncRunNowRpc, async () => {
    try {
      const vault = await vaultOrThrow();
      return { ok: true, message: await runNow(await syncConfig(vault)) };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  });

  // ---------- plugin-owned sync ----------

  server.handle(githubStatusRpc, async () => {
    const vault = await vaultOrThrow();
    const gh = await findGh();
    const branch = (await run("/usr/bin/git", ["-C", vault, "branch", "--show-current"])).stdout.trim();
    const remotes = (await run("/usr/bin/git", ["-C", vault, "remote", "-v"])).stdout
      .split("\n")
      .filter((l) => l.endsWith("(push)"))
      .map((l) => cleanRemote(l.split(/\s+/)[1] ?? ""))
      .filter(Boolean);
    const jobs = (await findVaultJobs(vault)).filter((l) => l !== PLUGIN_LABEL);
    return {
      ghFound: !!gh,
      accounts: await ghAccounts(gh),
      vaultBranch: branch,
      vaultRemotes: remotes,
      ...vaultCapabilities(vault),
      pluginLabel: PLUGIN_LABEL,
      pluginInstalled: existsSync(pluginScriptPath()),
      otherJobs: await Promise.all(jobs.map(async (label) => ({ label, name: await jobName(label), loaded: await jobLoaded(label) }))),
      scheduler: scheduler(),
      ...(await deviceState(vault)),
    };
  });

  server.handle(githubReposRpc, async ({ account }) => ({ repos: await listRepos(await findGh(), account) }));

  server.handle(githubCreateRepoRpc, async ({ account, name }) => ({ repo: await createRepo(await findGh(), account, name) }));

  server.handle(githubTestRpc, async ({ account, repo, branch }) => {
    try {
      return { ok: true, ...(await testRepo(await findGh(), account, repo, branch)) };
    } catch (e) {
      return { ok: false, message: (e as Error).message, branches: [] };
    }
  });

  /** Guard and merge driver for a vault with several devices; back to normal for a single device. */
  async function setUpDevices(vault: string, role: MemorySettings["sync"]["devices"]["role"]): Promise<string> {
    if (role === "single") {
      await removeGuard(vault);
      return "";
    }
    await installGuard(vault);
    return (await installMergeDriver(vault)) ? "Push guard and merge driver are on." : "Push guard is on.";
  }

  server.handle(syncApplyRpc, async ({ account, repo, branch, steps, times, enabled, disableJobs, devices, embedPreload }) => {
    try {
      const vault = await vaultOrThrow();
      const gh = await findGh();
      if (steps.push && (!gh || !account || !repo)) throw new Error("Pick a GitHub account and a repository first, or turn off Push.");
      const mainBranch = branch || (await run("git", ["-C", vault, "branch", "--show-current"])).stdout.trim();
      checkDevices(devices, mainBranch, steps.push);
      const preload = embedPreload ? expandHome(embedPreload) : "";
      if (preload && !(isAbsolute(preload) && existsSync(preload))) throw new Error(`The preload module was not found: ${embedPreload}`);
      const node = await resolveNode((await current()).nodePath);
      const embedModels = searchModels(vault).filter((m) => m.role === "embed").map((m) => m.path);
      await writePluginScript({ vault, node: node.path, gh, account, repo, branch, ...steps, searchModels: embedModels, devices, embedPreload: preload });
      const extra = await setUpDevices(vault, devices.role);
      const message = await saveSchedule({ vault, label: PLUGIN_LABEL, scriptPath: pluginScriptPath(), logPath: pluginLogPath() }, enabled, times);
      const off: string[] = [];
      for (const label of disableJobs) {
        if (label === PLUGIN_LABEL) continue;
        await setJobEnabled(label, false);
        off.push(label);
      }
      return { ok: true, message: [message, extra, off.length ? `Turned off ${off.length === 1 ? "1 older job" : `${off.length} older jobs`}.` : ""].filter(Boolean).join(" ") };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  });

  server.handle(syncJobToggleRpc, async ({ label, enabled }) => {
    try {
      return { ok: true, message: await setJobEnabled(label, enabled) };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  });

  server.handle(registryRpc, async () => {
    const vault = await vaultOrThrow();
    const { remotes } = readRegistry(vault);
    const known = new Set(Object.values(remotes));
    const c = load(vault);
    for (const n of c.index.notes) for (const p of n.projects) known.add(p);
    const seen = new Map<string, { calls: number; last: Date }>();
    for (const r of readAudit(vault)) {
      if (known.has(r.caller) || r.caller === OM_CALLER || r.caller === basename(vault) || r.caller === "sample-vault") continue;
      const s = seen.get(r.caller) ?? { calls: 0, last: r.at };
      s.calls++;
      if (r.at > s.last) s.last = r.at;
      seen.set(r.caller, s);
    }
    return {
      supported: registrySupported(vault),
      path: tildify(registryPath(vault)),
      remotes: Object.entries(remotes).map(([remote, project]) => ({ remote, project })),
      unknownCallers: [...seen.entries()]
        .sort((a, b) => b[1].last.getTime() - a[1].last.getTime())
        .map(([caller, s]) => ({ caller, calls: s.calls, lastSeen: s.last.toISOString() })),
    };
  });

  server.handle(registrySaveRpc, async ({ remotes }) => {
    try {
      const vault = await vaultOrThrow();
      if (!registrySupported(vault)) throw new Error("This vault's om uses folder names for projects, so it has no project list to edit.");
      const map: Record<string, string> = {};
      for (const r of remotes) map[r.remote.trim().replace(/\.git$/, "")] = r.project.trim();
      writeRegistry(vault, map);
      return { ok: true, message: `Saved ${remotes.length} projects. New agents pick this up on their next om call.` };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  });

  server.handle(projectFoldersRpc, async () => {
    try {
      const vault = await vaultOrThrow();
      const missing = missingProjectFolders(vault, projectIds(vault, load(vault).index));
      for (const p of missing) {
        mkdirSync(join(vault, "projects", p, "notes"), { recursive: true });
      }
      return {
        ok: true,
        created: missing.map((p) => `projects/${p}/notes/`),
        message: missing.length ? `Created ${missing.length} project folders. New work records go there from now on.` : "Every project already has a folder.",
      };
    } catch (e) {
      return { ok: false, created: [], message: (e as Error).message };
    }
  });

  server.handle(agentPreviewRpc, async ({ task, noteId, correction }) => {
    const vault = await vaultOrThrow();
    const c = load(vault, true);
    // A correction preview may have no text yet; show the shape of the prompt anyway.
    const { title, prompt } = agentPrompt(task, c.index, projectIds(vault, c.index), noteId, correction || "(your corrected fact)", {
      proposalsPath: tildify(join(proposalsDir(), "<this run>.jsonl")),
      scratchDir: tildify(join(dataDir(), "scratch")),
    });
    return { title, prompt, cwd: tildify(vault) };
  });

  server.handle(agentStartRpc, async ({ task, noteId, correction, provider, modeId, thinkingOptionId }, { paseo }) => {
    const vault = await vaultOrThrow();
    const c = load(vault, true);
    const scratchDir = join(dataDir(), "scratch");
    mkdirSync(scratchDir, { recursive: true });
    const { title, prompt } = agentPrompt(task, c.index, projectIds(vault, c.index), noteId, correction, {
      proposalsPath: newProposalsFile(task),
      scratchDir,
    });
    const resolved = await resolveProvider(paseo, provider || (await current()).agentProvider || "claude");
    const workspace = await paseo.workspaces.open(vault);
    const agent = await workspace.agents.create({
      title,
      config: {
        provider: resolved,
        ...(modeId ? { modeId } : {}),
        ...(thinkingOptionId ? { thinkingOptionId } : {}),
      },
      prompt,
    });
    return { agentId: agent.id, workspaceId: workspace.id, title, provider: resolved };
  });

  server.handle(searchRpc, async ({ query, limit }) => {
    const vault = await vaultOrThrow();
    return { hits: searchNotes(load(vault).index, query, limit ?? 60) };
  });

  server.handle(omHealthRpc, async () => {
    try {
      const vault = await vaultOrThrow();
      const node = await resolveNode((await current()).nodePath);
      if (!node.path) return { ok: false, text: "Node 24 or newer was not found." };
      // Say what search is doing first, so a missing or downloading model reads as that, not as a hang.
      const line = searchSummary(searchStatus(vault));
      const report = await callOm(vault, node.path, "health", {});
      return { ok: true, text: line ? `${line}\n\n${report}` : report };
    } catch (e) {
      return { ok: false, text: (e as Error).message };
    }
  });

  // ---------- search models (QMD) ----------

  /** The Node that runs om for agents, else the plugin's Node 24. The download worker needs only fetch (Node 18+). */
  async function nodeForSearch(): Promise<string> {
    const node = await resolveNode((await current()).nodePath);
    let path = node.path || omRegistration()?.node || "";
    if (!path) {
      const r = await run("/bin/sh", ["-lc", "command -v node"]);
      path = r.code === 0 ? r.stdout.trim() : "";
    }
    if (!path) throw new Error("No Node was found. Set the Node path in Agent memory settings.");
    return path;
  }

  server.handle(searchStatusRpc, async () => searchStatusWithSizes(await vaultOrThrow()));

  server.handle(searchDownloadRpc, async () => {
    try {
      const vault = await vaultOrThrow();
      startDownload(vault, await nodeForSearch());
      return { ok: true, message: "Search is off while the models download. It turns on by itself when they are ready." };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  });

  server.handle(searchToggleRpc, async ({ on }) => {
    try {
      return { ok: true, message: setSearch(await vaultOrThrow(), on) };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  });

  server.handle(searchTimeRecallRpc, async () => {
    try {
      const vault = await vaultOrThrow();
      if (searchStatus(vault).state !== "ready") throw new Error("Search must be on, with the models on disk, to time a recall.");
      // One session: start om first, so the time is the recall, not om's start-up.
      const om = await openOm(vault, await nodeForSearch());
      try {
        const t0 = Date.now();
        await om.call("recall", { query: "search speed check", limit: 3 }, 300_000);
        const ms = Date.now() - t0;
        writeLastRecall(ms);
        const slow = ms > SLOW_RECALL_MS;
        const secs = (ms / 1000).toFixed(1);
        return { ok: true, ms, slow, message: slow ? `One recall took ${secs} s. Turn search off to make recall fast.` : `One recall took ${secs} s.` };
      } finally {
        om.close();
      }
    } catch (e) {
      return { ok: false, ms: 0, slow: false, message: (e as Error).message };
    }
  });

  server.handle(omSearchRpc, async ({ query, limit }) => {
    try {
      const vault = await vaultOrThrow();
      const node = await resolveNode((await current()).nodePath);
      if (!node.path) return { ok: false, text: "Node 24 or newer was not found." };
      return { ok: true, text: await callOm(vault, node.path, "search", { query, limit: limit ?? 8 }) };
    } catch (e) {
      return { ok: false, text: (e as Error).message };
    }
  });

  // ---------- watch the sync log and notify on a failed run ----------
  let lastNotified = "";
  const timer = setInterval(async () => {
    try {
      const vault = resolveVault((await current()).vaultPath);
      if (!isVault(vault)) return;
      const cfg = await syncConfig(vault);
      if (!cfg.label) return;
      const text = readFileSync(await resolveLogPath(cfg), "utf8").slice(-16_384);
      const latest = parseRuns(text, 1)[0];
      if (!latest || latest.startedAt === lastNotified) return;
      if (!lastNotified) {
        lastNotified = latest.startedAt; // first look after start: remember, do not notify
        return;
      }
      lastNotified = latest.startedAt;
      if (!latest.ok) {
        await server.notifications.send({ title: "Memory sync failed", body: latest.summary, key: "agent-memory-sync" });
      }
    } catch {
      /* log missing or unreadable: nothing to report */
    }
  }, 60_000);

  return () => clearInterval(timer);
}
