#!/usr/bin/env bash
# Usage: scripts/kiro-task.sh K-001 read|exec
# Run from Git Bash, not the WSL bash that PowerShell finds first.
set -euo pipefail
root="$(git rev-parse --show-toplevel)"
id="$1"
mode="${2:-read}"
packet="$root/docs/tasks/$id.md"
out="$root/.build/$id"
[[ -f "$packet" ]] || { echo "Missing $packet" >&2; exit 2; }
mkdir -p "$out"
cd "$root"

case "$mode" in
  read) trust=(--trust-tools=fs_read,grep,glob) ;;
  exec)
    # kiro-cli 3.5.0 has no --sandbox. The Owner chooses what to trust.
    [[ -n "${KIRO_EXEC_TOOLS:-}" ]] || { echo "Set KIRO_EXEC_TOOLS (needs the Owner's yes)" >&2; exit 2; }
    trust=("--trust-tools=$KIRO_EXEC_TOOLS") ;;
  *) echo "mode must be read or exec" >&2; exit 2 ;;
esac

# Fingerprint product code, so we notice if Kiro edits it.
fingerprint() {
  { git ls-files -co --exclude-standard -- src test web | sort -u |
    while IFS= read -r f; do
      if [[ -f "$f" ]]; then echo "$f $(git hash-object "$f")"; else echo "$f missing"; fi
    done; } | git hash-object --stdin
}
before="$(fingerprint)"

code=0
kiro-cli chat --v3 --no-interactive "${trust[@]}" "$(cat "$packet")" \
  > "$out/output.log" 2> "$out/stderr.log" || code=$?

if [[ "$before" != "$(fingerprint)" ]]; then
  echo "Kiro changed product code. Review and discard those edits." >&2
  code=90
fi
echo "- $(date -u +%FT%TZ) | $id | kiro ($mode) | exit $code" >> "$root/docs/BUILD_LOG.md"
echo "exit=$code output=$out/output.log stderr=$out/stderr.log"
exit "$code"
