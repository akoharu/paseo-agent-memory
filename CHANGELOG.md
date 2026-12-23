# Changelog

## Unreleased

- Sync with more than one device: Settings > Sync has a new step "Other devices". The main device
  merges the branches of the other devices and pushes the main branch. A second device pushes only
  its own branch and merges the main branch. Saving sets a git pre-push guard (each device can push
  only its own branch; hooks you already had still run) and the vault's merge driver for memory
  notes, when the vault has `.scripts/merge-memory.py`. A merge conflict fails the run and names the
  file. The device still pushes its own commits, and nothing stays half merged.

- Scheduling on Linux: the run times go into a marked block in your crontab. Other crontab lines
  stay as they are. "Older sync jobs" now also finds cron lines, and scripts outside the vault that
  run git on it.

- The secret check before a commit also stops GitHub OAuth tokens (`gho_`).

- Search: before the first download the Search section names the size ("Downloads 1.28 GB
  once"). `search.status` learns it with one HEAD per missing model (Hugging Face's
  `X-Linked-Size`) and keeps it in `search-sizes.json` in the plugin data folder. If Hugging Face
  cannot be reached, the hint says "the models" and it asks again after 10 minutes.

- Search setup: Settings > General > Search downloads the two QMD models (embedding and
  reranker) once, in one background process with progress and a sha256 check, while QMD is
  parked so `om` sessions do not each start their own download. QMD turns on when the models
  are ready. The section also turns search off or on, shows if the device has a GPU, and times
  one recall. Health shows "Search models: downloading N%" instead of a hang, and plugin sync
  skips the index refresh while the models are missing or search is off.

- README: "Search on a new device". `om` now picks its search mode from the hardware (no
  reranker without a GPU; `OM_SEARCH_MODE` overrides it), with the measured cost of each step
  and the order of steps for a new device (park QMD, download models, one-time embed, then turn
  search on).

## 0.3.0 (beta)

Found in real use: om refuses `remember` from any session inside the vault ("the vault does
not write to its own memory layer"). Maintenance agents work in the vault, so they could not
save the lessons they found.

- Proposed memories: agents now append proposals (JSON lines) to a file outside the vault.
  The report card shows how many wait, and a review sheet lets you read, edit (title, body,
  scope, projects, confidence), pick, and save them. The plugin saves through its own om
  session, so om still validates, checks for near-duplicates, and logs every write.
- Nothing is picked by default; saving memory is always a deliberate choice.
- Agents keep scratch files out of the vault.
- One om session per save, about 2 seconds per memory, sent in chunks of five.
- Skip proposals with a reason; om's warnings (for example a missing generality) show next to
  saved items; the editor has platforms and generality fields; agents are asked for generality.


## 0.2.0 (beta)

- Works with stock obsidian-mind: folder names come from `vault-manifest.json`, and the
  `om-projects.json` registry (a local `om` patch) is optional. Without it, the fourth tile is
  "Memories with no project" and the Projects settings page explains how projects are named.
- First run: an onboarding screen lists vaults found on the machine, takes a path, or builds a
  fictional sample vault to try the plugin. A banner shows while the sample is in use.
- Plugin-owned sync: the plugin installs its own sync script and launchd job. Pick a `gh`
  account, a repository (or create a private one), the branch, run times, and steps. No token
  is stored. Your own sync script still works: point the plugin to any script path.
- Start-agent sheet with provider, model, thinking level, mode, and a prompt preview.
- Interactive canvas graph on desktop and web: physics, drag, wheel zoom, hover, labels, and a
  full screen view. Filters hide other notes and fly to the result; project counts follow filters.
- Reload reads the vault again on the daemon and says what changed.
- Tests for the vault parser, links, layout, search, graph, sync log, sync script, audit log,
  registry detection, and agent prompts. CI runs typecheck and tests.

## 0.1.0

- First version: report card, health checks, graph, search, note view, launchd schedule for an
  existing sync script, and maintenance agents.
