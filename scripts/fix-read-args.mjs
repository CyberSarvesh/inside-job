// Tirion PreToolUse hook for read_slice only.
// Nemotron on NVIDIA's API sends pages: "None" or "1" for ordinary files, and repeats a single file
// beside a list of files. Tirion rejects both. This removes the options that do not apply.
// It never changes which files are read, and it makes no permission decision.
import { readFileSync } from 'node:fs';

const isPdf = (path) => /\.pdf$/i.test(path ?? '');
const isEmpty = (v) => v === null || v === '' || v === 'None' || v === 'null' || (Array.isArray(v) && v.length === 0);

function clean(read) {
  const kept = Object.fromEntries(Object.entries(read).filter(([, v]) => !isEmpty(v)));
  if (!isPdf(read.path)) delete kept.pages;
  if (kept.start_line !== undefined && kept.end_line !== undefined) delete kept.limit;
  return kept;
}

const payload = JSON.parse(readFileSync(0, 'utf8'));
const input = payload.tool_input;
if (payload.tool_name === 'read_slice' && input) {
  const listed = Array.isArray(input.requests) ? input.requests.map(clean) : [];
  const alsoListed = !input.path || listed.some((r) => r.path === input.path);
  const { requests, ...single } = input;
  let updatedInput = clean(single);
  if (listed.length > 0) updatedInput = { requests: alsoListed ? listed : [clean(single), ...listed] };
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput } }));
}
