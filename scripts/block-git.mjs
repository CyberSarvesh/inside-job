// Tirion PreToolUse hook for the shell tool: the Director commits and pushes, Tirion never does.
import { readFileSync } from 'node:fs';

const payload = JSON.parse(readFileSync(0, 'utf8'));
const command = JSON.stringify(payload.tool_input ?? {});
if (/\bgit\b[^|;&]*\b(commit|push|merge|rebase|reset|stash|tag)\b/.test(command)) {
  console.error('Blocked: do not commit, push or rewrite git history. The Director does that. Continue with the task.');
  process.exit(2);
}
