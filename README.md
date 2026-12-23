<div align="center">

<img src="assets/icon.png" width="96" alt="Agent memory icon" />

# Agent memory

**See what your coding agents remember. Check it. Keep it backed up.**

A [Paseo](https://paseo.sh) plugin for the shared memory vault of your Claude Code and Codex agents,
built on [obsidian-mind](https://github.com/breferrari/obsidian-mind) and its `om` MCP server.

[![CI](https://github.com/akoharu/paseo-agent-memory/actions/workflows/ci.yml/badge.svg)](https://github.com/akoharu/paseo-agent-memory/actions/workflows/ci.yml)
![Status beta](https://img.shields.io/badge/status-beta-d29922)
![Paseo 0.18.2+](https://img.shields.io/badge/Paseo-0.18.2%2B-2f81f7)
![macOS](https://img.shields.io/badge/schedule-launchd%20%7C%20cron-555)
![React Native](https://img.shields.io/badge/UI-desktop%20%C2%B7%20web%20%C2%B7%20phone-8957e5)
![License MIT](https://img.shields.io/badge/license-MIT-3fb950)

<img src="assets/graph.gif" width="820" alt="The memory graph: filter to inferred facts, pick a project, zoom in, hover to light up linked notes, and drag a note" />

<sub>Every screenshot uses a fictional demo vault ("Acme"). No real memories are shown.</sub>

</div>

---

## Why

Your agents write to their shared memory all day: lessons, gotchas, decisions, and work records.
After a few weeks there are hundreds of notes, and three questions get hard to answer:

1. **What do my agents know?** Which projects have memory, and how is it connected?
2. **Is it correct?** Which facts were only guessed, which notes link to nothing, which were replaced?
3. **Is it backed up?** Did tonight's sync run, and did it push?

Agent memory answers all three on one screen inside Paseo, where your agents already run.
`om` stays the only writer of memories. The plugin shows, explains, and starts the fix.

## What you get

<table>
<tr>
<td width="50%" valign="top">

### A report card first

Sync state, backup age, and four health checks open the screen. Each check names one next action,
and shows if the problem grew since you last looked.

</td>
<td width="50%"><img src="assets/screenshots/report-card.png" alt="Report card with sync strip and health tiles" /></td>
</tr>
<tr>
<td valign="top">

### A graph you can play with

One island per project, wikilinks between notes, replaced memories in amber.
Drag notes, scroll to zoom, hover to light up neighbors, double-click to read.
Notes that changed since your last look pulse until you mark them seen.

</td>
<td><img src="assets/screenshots/graph.png" alt="Full screen memory graph" /></td>
</tr>
<tr>
<td valign="top">

### Filters that follow you

Press a health tile and the graph shows only those notes. Project counts follow the filter,
and picking a project scopes the tiles. The view flies to what the filter shows.

</td>
<td><img src="assets/screenshots/filter-inferred.png" alt="Graph filtered to inferred facts with project counts" /></td>
</tr>
<tr>
<td valign="top">

### Fixes run as agents

"Check with an agent" opens a sheet with the provider, model, thinking level, and mode from Paseo,
plus the exact prompt. The agent works in the vault, changes memories only through `om`,
and never commits. Your last choice is remembered.

</td>
<td><img src="assets/screenshots/agent-sheet.png" alt="Start agent sheet with provider, model, thinking, and mode" /></td>
</tr>
<tr>
<td valign="top">

### Proposed memories, reviewed by you

`om` does not accept memory writes from a session inside the vault, so maintenance agents
propose memories instead. The report card shows how many wait. Read each one, edit the title,
body, scope, or projects, pick the good ones, and the plugin saves them through `om`, which
still validates them and rejects near-duplicates.

### Read any note

Markdown body, confidence, scope, how it is known, links in and out, and "Correct this",
which starts `/om-correct` with the fact you type.

</td>
<td><img src="assets/screenshots/note.png" alt="Note view" /></td>
</tr>
<tr>
<td valign="top">

### Backup to GitHub, on your schedule

The plugin installs its own sync script and its launchd job (macOS) or cron lines (Linux), so sync runs even when Paseo is closed.
In settings you pick a GitHub account from `gh`, a repository it can push to (or create a new
private one), the branch, the run times, and what each run does: import Claude Code memories,
refresh the search index, commit, and push. No token is stored; the script asks `gh` for the
account's token at run time. More than one computer? See [Sync with more than one device](#sync-with-more-than-one-device). Already have a sync script you wrote? Point the plugin to it, and set its run times here.

</td>
<td><img src="assets/screenshots/schedule.png" alt="Sync schedule editor" /></td>
</tr>
</table>

<div align="center">
<img src="assets/screenshots/mobile.png" width="260" alt="The report card on a phone" />
<br /><sub>The same screen on a phone.</sub>
</div>

## The health checks

| Check | What it finds | One-press fix |
| --- | --- | --- |
| **Inbox to file** | Work records `om` could not file, because the project has no `projects/<id>/` folder | Add the project folders, then file the inbox with an agent |
| **Inferred facts** | Memories an agent reasoned out but never checked | An agent checks the newest ones and re-files them as `verified` |
| **No links** | Memories that link to nothing, alone in the graph | An agent links them from `brain/` topic notes (additive) |
| **Unmatched repos** | Repos that call `om` but are missing from `om-projects.json` | Add them in Settings → Projects |
| Memories with no project | Project-scoped memories that name no project | An agent sets the right project |
| Refused writes | `om` calls that were rejected in the last 30 days | Shown in the sync strip |

## How it works

```mermaid
flowchart LR
  subgraph Agents
    CC[Claude Code] & CX[Codex]
  end
  CC & CX -- "recall · remember · record_work" --> OM["om MCP server"]
  OM --> V[("obsidian-mind vault<br/>memories · inbox · brain")]
  P["Agent memory plugin<br/>(Paseo daemon)"] -- "reads notes, links,<br/>audit log, sync log" --> V
  P -- "writes run times" --> L["launchd or cron<br/>sync script"]
  L -- "commit + push" --> G[(private git remote)]
  P -- "starts maintenance agents" --> A["Paseo agent in the vault"] -- "writes through" --> OM
  UI["Paseo app<br/>desktop · web · phone"] <--> P
```

- The daemon side reads the vault on disk: frontmatter, `[[wikilinks]]`, `superseded_by`, the `om` audit log, and the sync log. A small force layout runs on the daemon, so the app gets a ready map.
- On desktop and web the graph is a live canvas (drag, zoom, hover, physics). On iOS and Android it falls back to native views.
- Machine-specific values (vault path, Node path, launchd label) come from settings or are detected from your Claude Code `om` registration and `~/Library/LaunchAgents`. Nothing personal is in the source.

## Setup

1. Install the plugin in Paseo, then open **Agent memory** in the sidebar.
2. The plugin looks for your obsidian-mind vault (through your Claude Code `om` registration and the usual folders). Pick one it found, enter a path, or press **Try with a sample vault** to explore with fictional data first.
3. For backups, open **Settings → Plugins → Agent memory → Sync**, pick a GitHub account from `gh`, a repository, and run times.

## Search on a new device (read this before you install)

`om` searches the vault with [QMD](https://github.com/tobi/qmd): keyword search (BM25), semantic
search (vectors from a local embedding model), and a local reranker model. Agents call it at the
start of almost every task, so its speed matters.

**The reranker needs a GPU.** Measured on a server with 8 old CPU cores and no GPU
(QMD 2.8.3, 0.6B models): keyword search 19 ms, keyword + semantic about 150 ms, the reranker
53 s for 10 candidates and 191 s for 40, with 6 GB of memory. One `recall` took 258 s.

The vault's `om` picks its search mode when it starts, from the hardware:

| Mode | What runs | Picked when |
| --- | --- | --- |
| `hybrid` | keyword + semantic + reranker | a GPU is found (Apple Silicon Mac, Linux with `/dev/nvidia0` or `/dev/kfd`) |
| `fast` | keyword + semantic, no reranker | no GPU is found |
| `keyword` | keyword only, no model | only when you set it |

So a new server needs no setting. To force a mode on one device, set `OM_SEARCH_MODE`
(`auto`, `hybrid`, `fast` or `keyword`) where `om` is registered, for example
`claude mcp add --scope user om -e OM_SEARCH_MODE=fast -- node <vault>/.claude/scripts/om-mcp.mjs`.
Never put the mode in `vault-manifest.json`: that file goes to every device.

Check it: `om` `health` prints a `Search mode:` line, for example
`fast (keyword + semantic, no reranker) (auto: no GPU found)`. No such line means the vault's
`om` does not have this change yet; it is a local patch in our vault (stock obsidian-mind always
reranks), so on a CPU-only device keep QMD uninstalled until it has it.

**The plugin does the model step for you.** Settings > Agent memory > General > Search shows
what search does on this device and offers one action:

| Search state | What it means | Action |
| --- | --- | --- |
| Search models are missing | QMD is on, but a model file is not on disk. Every `om` session would start its own 1.3 GB download and wait. | **Download models** |
| Downloading search models | QMD is parked (`qmd.off`), so `om` answers by keyword. One background process fetches the embedding and reranker models, shows progress, and checks each file's sha256 against Hugging Face. | none: search turns on by itself |
| Download failed | The error, for example a sha256 that does not match. QMD stays parked. | **Retry download** |
| Search is on | Both models are on disk. On a device without a GPU, **Time one recall** shows how long a recall takes. | **Turn search off** |
| Search is slow on this device | The last timed recall took more than 10 s. | **Turn search off** |
| Search is off | QMD is parked by your choice. Models stay on disk. | **Turn search on** |

"Park" renames `node_modules/@tobilu/qmd` to `qmd.off` once; after that, search on is a symlink
`qmd -> qmd.off` and search off removes the link. A running qmd process keeps its real path, so
turning search off does not break `om` sessions that are open. While the models are missing or
search is off, plugin sync skips the index refresh (the log says why), because `qmd embed` would
download the model inside the sync run. `Check om` puts a "Search models: ..." line on top of
the report, so a download in progress reads as that and not as a hang.

**Steps for a new device**, in this order:

1. Clone the vault and register `om`. Install QMD (`npm install --no-save @tobilu/qmd@2.8.3` in
   `<vault>/.claude/scripts`).
2. In the plugin, press **Download models** before you start agents (about 1.3 GB into
   `~/.cache/qmd/models`). Search turns on when both files pass the sha256 check.
3. Build the index once: `nice -n 19 node .../qmd/dist/cli/qmd.js --index <qmd_index> embed` in
   the background. With no GPU this one-time run takes hours (about 3.5 h for 1,400 notes on
   8 cores) and keeps the CPU busy at the lowest priority. Nothing has to wait for it: keyword
   search covers every note, and semantic search covers the notes embedded so far.
4. On a device without a GPU, press **Time one recall**. If it is slow, press **Turn search off**.
5. Run `om` `health` and one `recall` with a query from a new session. Expect the `Search mode`
   line and an answer in under a second once the embed has finished (a few seconds while it runs).

After the first run, only new or changed notes are embedded: about 5 to 10 seconds per note, in the
background (after `remember`, and in each sync run). A full run happens again only on a new
device, after the QMD cache (`~/.cache/qmd`) is deleted, or after the embedding model changes.

## Sync with more than one device

Two or more devices can write the same vault, for example a laptop and a server. Each device pushes
only its own branch, so they never overwrite each other.

| | Main device (one only) | Second device |
| --- | --- | --- |
| Pushes | the main branch | its own branch |
| Merges | the branch of every other device | the main branch |

1. On the second device: clone the vault repository, keep it on the main branch, and register `om`.
   In **Settings → Sync** pick **Second device** and give it a branch name.
2. On the main device: pick **Main device** and add that branch name.
3. Set the times. With "every hour", a memory from one device reaches the other in one or two hours.
   It is faster when the second device runs some minutes before the main device.

What saving does, besides the schedule:

- **Push guard.** `core.hooksPath` in the vault points to hooks from the plugin. The `pre-push` hook
  refuses a push to a branch of another device. Hooks you already had still run. Pick **Only this
  device** and save to put the old value back.
- **Merge driver.** If the vault has `.scripts/merge-memory.py`, the plugin sets it as the
  `om-memory` merge driver. `.gitattributes` in the vault says which files use it, for example
  `memories/**/*.md merge=om-memory`. The plugin does not write these two files.
- **Conflicts.** If git cannot merge, the run fails, names the file, and leaves the vault as it was.
  Your own commits are still pushed. Merge by hand in the vault, and the next runs continue.
- **Shared Claude memory folders.** Only for a device whose Claude memory folder started as a copy
  from another device. The value goes to the importer as `OM_CLAUDE_SHARED_DIRS`.

## Compatibility

| | Status |
| --- | --- |
| **Paseo** | 0.18.2 or newer, desktop, web, iOS, and Android |
| **Vault** | obsidian-mind with the `om` MCP server. Folder names are read from `vault-manifest.json` (`memory_root`, `mcp_inbox`). |
| **Projects** | Stock `om` names projects after the repo folder. If your `om` reads an `om-projects.json` registry (git remote → project id), the plugin finds it and adds the "Unmatched repos" check and a registry editor. |
| **Sync and schedule** | macOS (launchd) and Linux (cron). Push needs the GitHub CLI (`gh`) with a logged-in account. Reading the vault works on any OS. |
| **Optional** | A `.scripts/migrate-legacy-memory.ts` importer in the vault (copies Claude Code native memories) and a QMD install for search refresh. Sync skips these steps when they are missing. On a device without a GPU, read [Search on a new device](#search-on-a-new-device-read-this-before-you-install) first. |

This is a **beta**. It is used every day on one real vault, and the core paths are covered by tests,
but expect rough edges. Please open an issue with what you saw.

| Setting | Default | Used for |
| --- | --- | --- |
| Vault path | The vault `om` is registered with | Where notes are read |
| Node path | The Node `om` is registered with, else Node 24+ | Running `om` for health checks |
| Sync mode | Your own script, until you turn on plugin sync | Who runs the sync |
| GitHub account, repository, branch | The active `gh` account, the repo the vault already pushes to, the current branch | Plugin sync push target |
| Sync steps | Import, refresh index, commit, push | What each plugin sync run does |
| Other devices | Only this device | Which branches a sync pushes and merges |
| Job label | A job that already runs a script in the vault | Your own script mode |
| Provider and model | Your last choice | Maintenance agents |

## What it reads and writes

| | Paths |
| --- | --- |
| **Reads** | `memories/`, `inbox/`, `projects/`, `work/`, `brain/`, `reference/`, `om-projects.json`, `.claude/om-mcp-audit.jsonl`, the sync log, `git status` |
| **Writes, only after you press a button** | `om-projects.json`, empty `projects/<id>/notes/` folders, the launchd plist or a marked block in your crontab, the plugin sync script and its settings file in the Paseo plugin data folder. With more than one device: `core.hooksPath` and `merge.om-memory.*` in the vault's own git config |
| **Never** | Files under `memories/`. Memory changes go through `om`. |

Nothing is sent to any service except the git push you set up. Before every commit, the sync script
blocks changes that look like API keys or tokens.

## Development

```sh
npm install
npm run typecheck
npm test                           # vault parser, graph, sync log, sync script, prompts
paseo plugin install "$PWD"        # first time
paseo plugin reload agent-memory   # after each change
```

Make a fictional vault for screenshots and demos (`--stock` leaves out `om-projects.json`):

```sh
npx tsx scripts/make-demo-vault.ts /tmp/acme-vault
paseo plugin install "$PWD" --id agent-memory-demo
# then set the demo instance's vault path to /tmp/acme-vault in its settings
```

| Path | What it holds |
| --- | --- |
| `server/` | Vault reader, graph layout, audit log, launchd, cron, and git, `om` MCP client, agent prompts |
| `client/` | Report card, canvas graph (`web.ts`), native fallback, sheets, settings |
| `shared/` | Zod RPC contracts and settings |

## Credits

Built for [Paseo](https://paseo.sh). The memory model, `om`, and the vault layout come from
[obsidian-mind](https://github.com/breferrari/obsidian-mind).

MIT License.
