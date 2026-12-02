Agent memory shows the shared memory of your coding agents inside Paseo. It works with an [obsidian-mind](https://github.com/breferrari/obsidian-mind) vault that your agents read and write through the vault's `om` MCP server.

## What you see

- A sync strip: when the vault last synced and pushed, the result, the next run, changes not saved to git, and how many notes changed since you last looked.
- Health tiles: work records waiting in the inbox, inferred facts that nobody checked, memories with no links, and agents whose project is unknown. Press a tile to light up those notes in the graph.
- A memory graph: one island per project, wikilinks between notes, replaced memories, and rings on new notes. Drag to move, zoom with the buttons, tap a dot to read the note.
- Search over every memory and work record, and a note view with links in and out.
- Agent activity: om calls per project per day for the last 14 days, and who called om.

## What you can do

- Change the sync schedule. The plugin writes the times into the macOS launchd job that runs your sync script, so sync also runs when Paseo is closed. Run sync now from the same screen.
- Start a maintenance agent in the vault: file the inbox, check inferred facts, connect notes with no links, set missing projects, run a vault audit, or correct one memory with `/om-correct`. Agents change memories only through `om`.
- Edit the project list (`om-projects.json`) that om uses to match a repo to a project, and create the `projects/<id>/` folders that om needs to file work records.
- Get a Paseo notification when a sync run fails.

## Setup

- macOS for scheduling (launchd). Reading the vault works on any daemon OS.
- An obsidian-mind vault with the `om` MCP server. The plugin finds the vault and the Node binary from your Claude Code `om` registration, or you set them in settings.
- Node 24 or newer for `om`.
- A sync script in the vault and a launchd job that runs it. The plugin finds a job that already points at the vault, or you name one in settings.
- Paseo 0.18.2 or newer.

## Data and limits

- The plugin reads vault files and logs on the daemon machine only. It sends nothing to any service. Your own sync script decides what is pushed.
- It never edits files under `memories/`. It writes `om-projects.json`, empty `projects/<id>/notes/` folders, and the launchd job file, each only after you press a button.
- Maintenance agents use your default agent provider and run with the permissions you give them.
