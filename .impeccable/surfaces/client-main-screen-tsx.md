---
version: 1
slug: "client-main-screen-tsx"
primary_target: "client/main-screen.tsx"
related_targets: []
---

## Scope

Main screen of the Agent memory Paseo plugin (Operate mode). Audience: the author, checking the shared agent memory vault a few times a day after agent sessions, mostly on a wide desktop window, sometimes on a phone. Job: answer "what do my agents know, is it correct, is it backed up" in under a minute, then start the fix.

## Direction contract

THESIS: The screen is a vault report card: sync and backup state first, four health tiles that each name one next action, then the memory graph as the large working area. It refuses the category default of a full-screen decorative graph with health hidden in tabs.

OWN-WORLD: Paseo host theme tokens only (surface0/1/2, foreground, foregroundMuted, border, accent, destructive). Lucide icons. One stable hue per project, used only for graph nodes, project chips, and activity columns, always paired with a text label. State colors: warning for attention, destructive for failures. Tabular figures for counts and times.

STORY: The user sees whether the last sync and push worked and when the next one runs, sees which problems grew (inbox not processed, inferred facts, notes with no links, unknown project ids), presses a tile to light up those notes in the graph, opens a note, and starts a maintenance agent or runs sync now.

FIRST VIEWPORT: Row 1, full width: sync strip (status dot, last run time and result, last push commit, next run, Run now button, Schedule button). Row 2: four health tiles in one row (2x2 on compact), each with count, one-line next action, and an action button. Row 3: graph on the left (about 3/4 width) with project filter chips above it and zoom controls in its corner; right column: activity by project for 14 days on a shared time axis, then top callers. Selecting a node opens a note inspector sheet (Modal) with Markdown body, links in and out, and actions.

FORM: Vault report card, position 7 on my ordered list, dealt as lead. seed:71ed3aadef580a99. Signature move (raise from "Changes stay lit", competitive challenger): notes created or changed since the user last opened the screen keep an accent ring in the graph and a "new since last look" count on the strip until the user opens them or marks all seen. Raise from "Next decision band" (declined): every health tile names one next action, not only a count. Raise from "Score timeline" (declined): activity is one column per project on a shared time axis.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Unresolved

- Phone layout of the graph: pan by drag, zoom with buttons; pinch zoom later.
