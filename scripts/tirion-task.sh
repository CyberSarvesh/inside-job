#!/usr/bin/env bash
# Usage: scripts/tirion-task.sh T-001 [worktree-dir]
# Flags checked against tirion 0.5.0 and smoke-tested (T-000).
set -euo pipefail
root="$(git rev-parse --show-toplevel)"
id="$1"
dir="$(cd "${2:-$root}" && pwd)"
export TIRION_BUILD_PROVIDER_PROFILE="${TIRION_BUILD_PROVIDER_PROFILE:-nvidia}"
export TIRION_BUILD_BASE_MODEL="${TIRION_BUILD_BASE_MODEL:-nvidia/nemotron-3-ultra-550b-a55b}"
export TIRION_MAX_OUTPUT_TOKENS="${TIRION_MAX_OUTPUT_TOKENS:-49152}"
export TIRION_REASONING_EFFORT="${TIRION_REASONING_EFFORT:-low}"
packet="$root/docs/tasks/$id.md"
out="$root/.build/$id"
[[ -f "$packet" ]] || { echo "Missing $packet" >&2; exit 2; }
mkdir -p "$out"

# Corrects a bad option Nemotron sends when reading files; see the script for details.
hook_script="$(cygpath -m "$root/scripts/fix-read-args.mjs" 2>/dev/null || echo "$root/scripts/fix-read-args.mjs")"
hooks="{\"hooks\":{\"PreToolUse\":[{\"matcher\":\"read_slice\",\"hooks\":[{\"type\":\"command\",\"command\":\"node $hook_script\"}]}]}}"

code=1
for attempt in 1 2 3; do
  code=0
  tirion --prompt "@$packet" --cd "$dir" \
    --hooks-config "$hooks" \
    --access "${TIRION_ACCESS:-workspace}" \
    --prompt-permission-mode fail-on-ask \
    --format result-json --timeout "${TIRION_TIMEOUT:-1800}" \
    > "$out/result.json" 2> "$out/stderr.log" || code=$?
  [[ "$code" -eq 75 ]] || break   # 75 = provider connection lost, safe to rerun
  sleep $((attempt * ${RETRY_DELAY:-20}))
done

session="$(node -e '
  try { console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).session_id || "unknown") }
  catch { console.log("unknown") }' "$out/result.json")"
echo "- $(date -u +%FT%TZ) | $id | tirion | session $session | exit $code" >> "$root/docs/BUILD_LOG.md"
echo "exit=$code result=$out/result.json stderr=$out/stderr.log"
exit "$code"
