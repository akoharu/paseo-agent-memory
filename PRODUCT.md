# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

The plugin is React Native code that the Paseo app renders. It runs in the Paseo desktop app, in the browser, and in the Paseo phone apps. It follows Paseo's own design language on every device and does not change its design per operating system.

## Users

Primary user: the author, a software developer who runs Claude Code and Codex agents in Paseo many times a day, across several work and personal repos. The agents share one memory vault and write to it all day through the `om` MCP server.

Secondary users: none yet. The plugin is personal first. Paths and schedules stay configurable so it can become public later.

## Product Purpose

Agent memory is a Paseo plugin that makes the shared agent memory vault visible and easy to look after. The vault is an obsidian-mind Obsidian vault on the daemon machine. Agents read and write it through the `om` MCP server. The plugin does not replace `om`.

It has four jobs:

1. See the memory: a graph of memories grouped by project, with the wikilinks between them, and a browser to search and read any note.
2. Keep the memory healthy: show weak spots (inferred facts, superseded notes, notes with no links or no project, inbox work records that nobody processed) and start the fix.
3. See agent activity: which projects and agents recall, remember, and record work, and when.
4. Control sync: set when the vault imports Claude Code native memories, refreshes the search index, commits, and pushes to the private GitHub backup, run it now, and read the result.

Success means the user can answer "what do my agents know, is it correct, and is it backed up" from Paseo in under a minute, and fix problems without opening a terminal.

## Positioning

The vault already has the data and the `om` tools. The plugin adds the missing view: a live map and a control panel inside the app where the agents run. Changes to memories go through `om` (so validation, the audit log, and the search index stay correct). Big maintenance jobs, such as processing the inbox, start as Paseo agents in the vault folder.

## Operating Context

- Used in the Paseo desktop app on macOS, on a wide window, a few times a day: after a big agent session, before a handoff, and when a memory seems wrong. Sometimes checked on the phone.
- Vault size today: about 550 memories, about 100 inbox work records, 626 wikilinks, 540 `om` calls in the audit log. It grows by 10 to 40 notes a day.
- Sync runs from a launchd job (macOS) or cron (Linux), so it works while Paseo is closed. Either the plugin installs its own script (pick a gh account, a repository, the branch, times, and steps), or the user points the plugin to a sync script they wrote. A run can import native Claude Code memories (when the vault has an importer script), refresh the search index, commit with a secret check, and push to a private git remote. More than one device can write the vault: each device pushes only its own branch, and the main device merges the others.

## Capabilities and Constraints

- Reads vault files directly on the daemon machine: `memories/`, `inbox/`, `brain/`, `om-projects.json`, `vault-manifest.json`, `.claude/om-mcp-audit.jsonl`, and the sync logs in `~/Library/Logs`.
- Writes memory only through `om` tools (`remember` with `supersedes`). Never edits files under `memories/` directly.
- Edits `om-projects.json` (project registry) and the launchd plist or a marked crontab block for the sync schedule. With more than one device, it sets the push guard and the merge driver in the vault's git config.
- Starts Paseo agents in the vault for `/om-intake`, `/om-tidy`, and `/om-vault-audit`, only after a clear user action.
- Paseo plugin rules: React Native primitives only, no DOM or HTML elements, colors from the host theme tokens, `layout.compact` for phones. Paseo 0.18.2 or later.
- Notes can hold sensitive operational detail (hosts, account names). Nothing leaves the daemon machine except the existing git push.

## Brand Commitments

- Name: Agent memory.
- The interface must feel like part of Paseo: host theme colors, Lucide icons, Paseo UI components.
- All text is plain English for readers who use English as a second language: short sentences, common words, no idioms.

## Evidence on Hand

- The author's real vault, its runbook, and the om audit log. Never put their content in the repository, screenshots, or the listing.
- No screenshots, users, or listing yet. Do not invent them.

## Product Principles

1. `om` stays the source of truth for writes. The plugin shows, explains, and starts work; it never rewrites a memory file itself.
2. Problems first. The default view shows what needs attention before it shows decoration.
3. Every number links to the notes behind it.
4. Native to Paseo on desktop and phone.
5. Safe by default: schedule changes, pushes, and agent starts happen only after a clear user action, and their result is shown.

## Accessibility & Inclusion

- Plain English for ESL readers in all labels, hints, and messages.
- Text color always comes from the host theme, so the plugin stays readable in light and dark themes.
- Project colors in the graph are never the only signal: every node also has a label or a list entry.
- Every pressable control has an accessibility label, and layouts work on narrow phone screens.
