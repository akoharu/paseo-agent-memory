<div align="center">

<img src="assets/icon.png" width="96" alt="Agent memory icon" />

# Agent memory

**See what your coding agents remember. Check it. Keep it backed up.**

A [Paseo](https://paseo.sh) plugin for the shared memory vault of your Claude Code and Codex agents,
built on [obsidian-mind](https://github.com/breferrari/obsidian-mind) and its `om` MCP server.

![Paseo 0.18.2+](https://img.shields.io/badge/Paseo-0.18.2%2B-2f81f7)
![macOS](https://img.shields.io/badge/schedule-macOS%20launchd-555)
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

### Read any note

Markdown body, confidence, scope, how it is known, links in and out, and "Correct this",
which starts `/om-correct` with the fact you type.

</td>
<td><img src="assets/screenshots/note.png" alt="Note view" /></td>
</tr>
<tr>
<td valign="top">

### Sync on your schedule

Pick run times or a preset. The plugin writes them into the macOS launchd job that runs your
sync script, so sync also runs when Paseo is closed. Run it now from the same strip, and get a
Paseo notification if a run fails.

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
  P -- "writes run times" --> L["launchd job<br/>sync script"]
  L -- "commit + push" --> G[(private git remote)]
  P -- "starts maintenance agents" --> A["Paseo agent in the vault"] -- "writes through" --> OM
  UI["Paseo app<br/>desktop · web · phone"] <--> P
```

- The daemon side reads the vault on disk: frontmatter, `[[wikilinks]]`, `superseded_by`, the `om` audit log, and the sync log. A small force layout runs on the daemon, so the app gets a ready map.
- On desktop and web the graph is a live canvas (drag, zoom, hover, physics). On iOS and Android it falls back to native views.
- Machine-specific values (vault path, Node path, launchd label) come from settings or are detected from your Claude Code `om` registration and `~/Library/LaunchAgents`. Nothing personal is in the source.

## Setup

1. Have an obsidian-mind vault with the `om` MCP server, and Node 24 or newer for `om`.
2. Install the plugin in Paseo, then open **Agent memory** in the sidebar.
3. The plugin finds the vault, Node, and an existing launchd sync job on its own. If it does not, set them in **Settings → Plugins → Agent memory**.

| Setting | Default | Used for |
| --- | --- | --- |
| Vault path | The vault `om` is registered with | Where notes are read |
| Node path | The Node `om` is registered with, else Node 24+ | Running `om` for health checks |
| launchd label | A job that already runs a script in the vault | The sync schedule |
| Sync script | `.scripts/eod-push.sh` | Creating a job when none exists |
| Provider and model | Your last choice | Maintenance agents |

## What it reads and writes

| | Paths |
| --- | --- |
| **Reads** | `memories/`, `inbox/`, `projects/`, `work/`, `brain/`, `reference/`, `om-projects.json`, `.claude/om-mcp-audit.jsonl`, the sync log, `git status` |
| **Writes, only after you press a button** | `om-projects.json`, empty `projects/<id>/notes/` folders, the launchd plist |
| **Never** | Files under `memories/`. Memory changes go through `om`. |

Nothing is sent to any service. Your own sync script decides what is pushed.

## Development

```sh
npm install
npm run typecheck
paseo plugin install "$PWD"        # first time
paseo plugin reload agent-memory   # after each change
```

Make a fictional vault for screenshots and demos:

```sh
node scripts/make-demo-vault.mjs /tmp/acme-vault
paseo plugin install "$PWD" --id agent-memory-demo
# then set the demo instance's vault path to /tmp/acme-vault in its settings
```

| Path | What it holds |
| --- | --- |
| `server/` | Vault reader, graph layout, audit log, launchd and git, `om` MCP client, agent prompts |
| `client/` | Report card, canvas graph (`web.ts`), native fallback, sheets, settings |
| `shared/` | Zod RPC contracts and settings |

## Credits

Built for [Paseo](https://paseo.sh). The memory model, `om`, and the vault layout come from
[obsidian-mind](https://github.com/breferrari/obsidian-mind).

MIT License.
