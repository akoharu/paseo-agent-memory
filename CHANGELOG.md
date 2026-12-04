# Changelog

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
