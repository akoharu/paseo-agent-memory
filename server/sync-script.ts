/**
 * The vault sync script the plugin installs. launchd runs it, so it works while Paseo is closed.
 * All values come from sync.env next to the script, which the plugin writes from its settings.
 * No token is stored: the script asks `gh` for the chosen account's token at run time.
 *
 * Log lines keep the format the plugin parses: "<ISO time> <message>", "FAILED: ...",
 * "committed N files", "pushed <sha> to ...", "nothing to push".
 *
 * Bash "${" is written as ${"${"} so the JS template literal does not read it as interpolation.
 */
export const SYNC_SCRIPT = String.raw`#!/bin/bash
# Agent memory vault sync. Written by the Agent memory Paseo plugin.
# Change settings in Paseo (Settings > Plugins > Agent memory > Sync), not in this file:
# the plugin rewrites it when you save.
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=/dev/null
. "$HERE/sync.env"

log() { echo "$(date +%Y-%m-%dT%H:%M:%S%z) $*"; }
notify() { /usr/bin/osascript -e "display notification \"$1\" with title \"$2\"" >/dev/null 2>&1 || true; }
fail() {
	log "FAILED: $*"
	notify "$*" "Agent memory sync failed"
	exit 1
}

# One run at a time. A lock older than an hour is from a crashed run.
LOCK="$HERE/sync.lock"
if [ -d "$LOCK" ] && [ -n "$(find "$LOCK" -maxdepth 0 -mmin +60 2>/dev/null)" ]; then rmdir "$LOCK" 2>/dev/null; fi
if ! mkdir "$LOCK" 2>/dev/null; then
	log "skipped: another sync is running"
	exit 0
fi
trap 'rmdir "$LOCK" 2>/dev/null' EXIT

cd "$VAULT" || fail "vault not found at $VAULT"
git rev-parse --git-dir >/dev/null 2>&1 || fail "the vault is not a git repository"
CURRENT="$(git branch --show-current)"
if [ -n "$BRANCH" ] && [ "$CURRENT" != "$BRANCH" ]; then fail "vault is on branch $CURRENT, expected $BRANCH"; fi
[ -n "$BRANCH" ] || BRANCH="$CURRENT"

warn=""
wrote_notes=0

# 1. Copy new and changed Claude Code native memories into the vault (only if the vault has .scripts/migrate-legacy-memory.ts).
if [ "$DO_IMPORT" = 1 ] && [ -f .scripts/migrate-legacy-memory.ts ] && [ -x "$NODE" ]; then
	if out="$("$NODE" --experimental-strip-types .scripts/migrate-legacy-memory.ts --claude-only --manifest "$IMPORT_MANIFEST" --write 2>&1)"; then
		summary="$(/usr/bin/python3 - "$IMPORT_MANIFEST" <<'PY'
import json, sys
m = json.load(open(sys.argv[1]))
c = m.get("counts", {}).get("claude", {})
problems = [e for e in m.get("entries", []) if e.get("disposition") in ("failed", "quarantined")]
print(f"imported={c.get('imported', 0)} updated={c.get('updated', 0)} problems={len(problems)}")
PY
)"
		log "claude memory sync: $summary"
		case "$summary" in *"problems=0"*) ;; *) warn="some Claude memories were not copied, see the log" ;; esac
		case "$summary" in "imported=0 updated=0"*) ;; *) wrote_notes=1 ;; esac
	else
		log "claude memory sync failed: $(echo "$out" | tail -3)"
		warn="Claude memory import failed, see the log"
	fi
fi

# 2. Keep om search current for notes written outside om.
#    Skipped while search is off (QMD parked as qmd.off) or a model file is missing:
#    "qmd embed" would download the model inside this run and hold the lock for many minutes.
QMD="$VAULT/.claude/scripts/node_modules/@tobilu/qmd/dist/cli/qmd.js"
models_missing=""
while IFS= read -r m; do [ -z "$m" ] || [ -f "$m" ] || models_missing="$m"; done <<< "$(printf '%s' "${"${"}SEARCH_MODELS:-}" | tr ':' '\n')"
if [ "$DO_INDEX" = 1 ] && [ "$wrote_notes" = 1 ] && [ ! -f "$QMD" ] && [ -f "$VAULT/.claude/scripts/node_modules/@tobilu/qmd.off/dist/cli/qmd.js" ]; then
	log "search index refresh skipped: search is off"
elif [ "$DO_INDEX" = 1 ] && [ "$wrote_notes" = 1 ] && [ -f "$QMD" ] && [ -n "$models_missing" ]; then
	log "search index refresh skipped: search models are not downloaded ($(basename "$models_missing"))"
elif [ "$DO_INDEX" = 1 ] && [ "$wrote_notes" = 1 ] && [ -f "$QMD" ] && [ -x "$NODE" ]; then
	INDEX="$(/usr/bin/python3 -c 'import json;print(json.load(open("vault-manifest.json")).get("qmd_index",""))' 2>/dev/null)"
	if [ -n "$INDEX" ]; then
		"$NODE" "$QMD" --index "$INDEX" update >/dev/null 2>&1 && "$NODE" "$QMD" --index "$INDEX" embed >/dev/null 2>&1 \
			&& log "search index refreshed" || warn="${"${"}warn:+$warn; }search index refresh failed"
	fi
fi

# 3. Commit everything that changed, after a last check for secrets.
git add -A || fail "git add failed"
if ! git diff --cached --quiet; then
	if git diff --cached -U0 | grep -E '^\+' | grep -qE '([sr]k_live_[A-Za-z0-9]{10}|sk-ant-[A-Za-z0-9_-]{20}|sk-proj-[A-Za-z0-9_-]{20}|ghp_[A-Za-z0-9]{30}|github_pat_[A-Za-z0-9_]{20}|AKIA[0-9A-Z]{16}|xox[bp]-[0-9A-Za-z-]{10}|-----BEGIN [A-Z ]*PRIVATE KEY-----|AIza[0-9A-Za-z_-]{35}|eyJhbGciOi[A-Za-z0-9_-]{20,})'; then
		git reset -q
		fail "possible secret in the changes, nothing committed"
	fi
	files=$(git diff --cached --name-only | wc -l | tr -d ' ')
	git -c user.name="$COMMIT_NAME" -c user.email="$COMMIT_EMAIL" commit -q -m "Memory sync $(date +%Y-%m-%d) ($files files)" || fail "git commit failed"
	log "committed $files files"
fi

# 4. Push to the chosen GitHub repo with the chosen gh account. Push only, never pull.
if [ "$DO_PUSH" = 1 ]; then
	[ -n "$REPO" ] || fail "no GitHub repo chosen"
	[ -x "$GH" ] || fail "gh CLI not found at $GH"
	SYNC_TOKEN="$("$GH" auth token --user "$GH_ACCOUNT" 2>/dev/null)" || fail "no gh token for $GH_ACCOUNT; run gh auth login"
	export SYNC_TOKEN
	URL="https://github.com/$REPO.git"
	# Use a remote that already points at the repo, so its tracking branch stays current.
	REMOTE="$(git remote -v | awk -v r="github.com[:/]$REPO(\\.git)?$" '$2 ~ r && $3 == "(push)" {print $1; exit}')"
	TARGET="${"${"}REMOTE:-$URL}"
	AUTH=(-c credential.helper= -c 'credential.helper=!f() { echo username=x-access-token; echo "password=$SYNC_TOKEN"; }; f')
	REMOTE_SHA="$(git "${"${"}AUTH[@]}" ls-remote "$URL" "refs/heads/$BRANCH" 2>/dev/null | cut -f1)"
	if [ "$REMOTE_SHA" = "$(git rev-parse HEAD)" ]; then
		log "nothing to push"
	else
		out="$(git "${"${"}AUTH[@]}" push -q "$TARGET" "HEAD:refs/heads/$BRANCH" 2>&1)" || fail "git push rejected (remote ahead or no access to $REPO): $(echo "$out" | grep -v '^remote:' | tail -1)"
		[ -n "$REMOTE" ] && git "${"${"}AUTH[@]}" fetch -q "$REMOTE" "$BRANCH" 2>/dev/null
		log "pushed $(git rev-parse --short HEAD) to $REPO/$BRANCH"
	fi
fi

if [ -n "$warn" ]; then notify "$warn" "Agent memory sync"; fi
`;
