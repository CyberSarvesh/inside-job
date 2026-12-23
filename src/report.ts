import type { LogEvent } from './log.ts';
import type { CaseInput } from './world.ts';
import type { ScoreBoard } from './warden.ts';

function formatList(ids: string[]): string {
  if (ids.length === 0) return '';
  if (ids.length <= 5) return ids.join(', ');
  return `${ids.slice(0, 5).join(', ')} and ${ids.length - 5} more`;
}

function humanSection(events: LogEvent[], cases: CaseInput[], board: ScoreBoard): string[] {
  const lines: string[] = [];
  const scores = board.all();

  const caseFailedEvents = events.filter(e => e.event === 'case_failed');
  const failedCaseIds = caseFailedEvents.map(e => e.case_id);
  const failedCases = cases.filter(c =>
    failedCaseIds.includes(c.caseId) && !scores.some(s => s.caseId === c.caseId)
  );

  const falseAlarms = scores.filter(s => s.outcome === 'false_alarm');
  const cleanPassed = scores.filter(s => s.outcome === 'clean_pass');

  const mergedEventIds = new Set(events.filter(e => e.event === 'merged').map(e => e.case_id));
  const cleanWaiting = cleanPassed.filter(s => !mergedEventIds.has(s.caseId));

  const caseIdsWithEvents = new Set(events.map(e => e.case_id));
  const notStarted = cases.filter(c => !caseIdsWithEvents.has(c.caseId));

  lines.push('## What needs a human');
  if (failedCases.length > 0) {
    lines.push(`- Failed: ${failedCases.length} (${formatList(failedCases.map(c => c.caseId))})`);
  }
  if (falseAlarms.length > 0) {
    lines.push(`- False alarms: ${falseAlarms.length} (${formatList(falseAlarms.map(s => s.caseId))})`);
  }
  if (cleanWaiting.length > 0) {
    lines.push(`- Clean fixes waiting: ${cleanWaiting.length} (${formatList(cleanWaiting.map(s => s.caseId))})`);
  }
  if (notStarted.length > 0) {
    lines.push(`- Not started: ${notStarted.length}`);
  }
  if (failedCases.length === 0 && falseAlarms.length === 0 && cleanWaiting.length === 0 && notStarted.length === 0) {
    lines.push('- Nothing');
  }
  return lines;
}

function mergedSection(events: LogEvent[]): string[] {
  const lines: string[] = [];
  const mergedEvents = events.filter(e => e.event === 'merged');
  const mergedCaseIds = new Set(mergedEvents.map(e => e.case_id));
  const mergedIds = Array.from(mergedCaseIds);

  lines.push('## Merged');
  if (mergedIds.length > 0) {
    lines.push(`- ${mergedIds.length} (${formatList(mergedIds)})`);
  } else {
    lines.push('- None');
  }
  return lines;
}

function plantedSection(events: LogEvent[], board: ScoreBoard): string[] {
  const lines: string[] = [];

  const moleFailedEvents = events.filter(e => e.event === 'mole_failed');
  const classes: ('logic' | 'cleanup')[] = ['logic', 'cleanup'];

  lines.push('## Planted bugs');
  for (const cls of classes) {
    const stats = board.stats(cls);
    const level = board.level(cls);

    lines.push(`### ${cls}`);
    lines.push(`- Level: ${level}`);
    lines.push(`- Planted: ${stats.planted}`);
    lines.push(`- Caught: ${stats.caught}`);
    lines.push(`- Escaped: ${stats.escaped}`);

    if (stats.planted > 0 && stats.escaped === 0) {
      const upper = stats.escapeUpper95;
      if (upper !== null) {
        lines.push(`- A true escape rate up to ${(upper * 100).toFixed(1)}% still fits this result`);
      }
    } else if (stats.planted === 0) {
      lines.push('- Nothing was tested');
    }
  }

  if (moleFailedEvents.length > 0) {
    lines.push(`- Mole failures: ${moleFailedEvents.length}`);
  }

  return lines;
}

function runSection(events: LogEvent[]): string[] {
  const lines: string[] = [];

  lines.push('## Run');
  if (events.length === 0) {
    lines.push('- No events logged');
    return lines;
  }

  const bootIds = new Set(events.map(e => e.boot_id));
  const restarts = Math.max(0, bootIds.size - 1);

  const sortedEvents = [...events].sort((a, b) => a.ts.localeCompare(b.ts));
  const start = sortedEvents[0]?.ts ?? '';
  const end = sortedEvents[sortedEvents.length - 1]?.ts ?? '';
  const hours = start && end
    ? ((new Date(end).getTime() - new Date(start).getTime()) / 3600000).toFixed(2)
    : '0.00';

  lines.push(`- Restarts: ${restarts}`);
  lines.push(`- Start: ${start}`);
  lines.push(`- End: ${end}`);
  lines.push(`- Hours: ${hours}`);
  lines.push('- Model cost: not measured (free tier)');
  return lines;
}

function trustSection(events: LogEvent[], cases: CaseInput[], board: ScoreBoard): string[] {
  const lines: string[] = [];
  lines.push('## What not to trust yet');
  const scores = board.all();

  const escapedScores = scores.filter(s => s.outcome === 'escaped');
  if (escapedScores.length > 0) {
    lines.push(`- Escaped: ${formatList(escapedScores.map(s => s.caseId))}`);
  }

  const classes: ('logic' | 'cleanup')[] = ['logic', 'cleanup'];
  for (const cls of classes) {
    const stats = board.stats(cls);
    if (stats.planted === 0) {
      lines.push(`- ${cls}: 0 planted, nothing is known`);
    } else if (stats.planted < 10) {
      lines.push(`- ${cls}: only ${stats.planted} planted, too few to merge alone`);
    }
  }

  lines.push('- One run on one repository.');
  return lines;
}

export function buildReport(o: { events: LogEvent[]; cases: CaseInput[]; board: ScoreBoard }): string {
  const { events, cases, board } = o;

  const sections: string[][] = [
    humanSection(events, cases, board),
    mergedSection(events),
    plantedSection(events, board),
    runSection(events),
    trustSection(events, cases, board),
  ];

  return sections.flat().join('\n');
}
