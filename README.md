# Agent memory (Paseo plugin)

See, check, and back up the shared memory of your coding agents in Paseo. Works with an
[obsidian-mind](https://github.com/breferrari/obsidian-mind) vault and its `om` MCP server.
`om` stays the only writer of memories; this plugin adds the view, the health checks, the sync
schedule, and buttons that start maintenance agents.

See [OVERVIEW.md](OVERVIEW.md) for what it does.

## Layout

| Path | What it holds |
| --- | --- |
| `shared/contracts.ts` | Zod RPC contracts (graph, note, overview, sync, registry, agent start) |
| `shared/settings.ts` | Host settings (vault, node, launchd label, script) and device view state |
| `server/vault.ts` | Reads notes, frontmatter, wikilinks, `superseded_by`; plain text search |
| `server/graph.ts` | Graph build and force layout (spatial grid, warm start from the last layout) |
| `server/audit.ts` | `om-mcp-audit.jsonl` activity and `om-projects.json` |
| `server/sync.ts` | launchd plist read/write (`plutil`), `launchctl` bootstrap/kickstart, log parsing, git state |
| `server/om.ts` | Minimal MCP stdio client for `om` (one process per call, caller `paseo-agent-memory`) |
| `server/agents.ts` | Prompts for maintenance agents started in the vault |
| `client/main-screen.tsx` | Report card: sync strip, health tiles, graph, activity |
| `client/graph-view.tsx` | Graph drawn with React Native views; pan, pinch, zoom, tap to pick |

## Develop

```sh
npm install
npm run typecheck
paseo plugin install "$PWD"      # first time
paseo plugin reload agent-memory  # after each change
paseo plugin logs agent-memory
```

## Safety

- No machine-specific value lives in source. The vault path, Node path, and launchd label come
  from settings, or are detected from the Claude Code `om` registration and `~/Library/LaunchAgents`.
- Paths shown in the app use `~` instead of the home folder. Git remotes are shown without credentials.
- Before publishing: run `npm run typecheck`, scan for personal data and secrets, and take
  screenshots from a demo vault only.

## License

MIT
