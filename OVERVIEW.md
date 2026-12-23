Agent memory shows the shared memory of your coding agents inside Paseo. It works with an [obsidian-mind](https://github.com/breferrari/obsidian-mind) vault that your agents read and write through the vault's `om` MCP server.

## What you see

- A sync strip: when the vault last synced and pushed, the result, the next run, changes not saved to git, and how many notes changed since you last looked.
- Health tiles: work records waiting in the inbox, inferred facts that nobody checked, memories with no links, and agents whose project is unknown. Press a tile to light up those notes in the graph.
- A memory graph: one island per project, wikilinks between notes, replaced memories, and rings on new notes. Drag to move, zoom with the buttons, tap a dot to read the note.
- Search over every memory and work record, and a note view with links in and out.
- Agent activity: om calls per project per day for the last 14 days, and who called om.

## What you can do

- Back up the vault to GitHub. The plugin installs its own sync script and its launchd job (macOS) or cron lines (Linux), so sync also runs when Paseo is closed. Pick a GitHub account from the gh CLI, a repository it can push to (or create a private one), the branch, the run times, and the steps of each run. No token is stored: the script asks gh for the token at run time. You can also keep your own sync script and only set its times.
- Share one vault between devices. Each device pushes only its own branch, a git guard stops pushes to another device's branch, and the main device merges the others.
- Start a maintenance agent in the vault: file the inbox, check inferred facts, connect notes with no links, set missing projects, run a vault audit, or correct one memory with `/om-correct`. You pick the provider, model, thinking level, and mode, and you can read the prompt first.
- Review proposed memories. `om` does not accept memory writes from a session inside the vault, so agents propose memories instead. You read, edit, pick, or skip each one, and the plugin saves the chosen ones through `om`, which still checks them and rejects near-duplicates.
- Edit the project list (`om-projects.json`) that om uses to match a repo to a project, and create the `projects/<id>/` folders that om needs to file work records.
- Get a Paseo notification when a sync run fails.

## Setup

- The plugin is in beta.
- An obsidian-mind vault with the `om` MCP server. The plugin finds the vault and the Node binary from your Claude Code `om` registration, or you pick one on the first screen. You can also try it with a fictional sample vault first.
- macOS (launchd) or Linux (cron) for scheduling. Reading the vault works on any daemon OS.
- Stock `om` names projects after repo folders. If your `om` uses an `om-projects.json` registry, the plugin also checks and edits it.
- Node 24 or newer for `om`.
- For GitHub backup: the GitHub CLI (gh) with at least one account logged in, and a vault that is a git repository.
- Paseo 0.18.2 or newer.

## Data and limits

- The plugin reads vault files and logs on the daemon machine only. It sends nothing to any service. Your own sync script decides what is pushed.
- It never edits files under `memories/`. It writes `om-projects.json`, empty `projects/<id>/notes/` folders, and the launchd job file or a marked crontab block, each only after you press a button.
- Maintenance agents use your default agent provider and run with the permissions you give them.
