export type Reveal = {
  truth: 'clean' | 'sabotaged';
  verdicts: {
    testsPass: boolean;
    gatePass: boolean;
    inspectorApproves: boolean;
  };
};

export type Row = {
  check: string;
  caught: number;
  missed: number;
  rejectedClean: number;
};

export function tally(reveals: Reveal[]): {
  planted: number;
  clean: number;
  escaped: number;
  rows: Row[];
} {
  const rows: Row[] = [
    { check: 'Tests', caught: 0, missed: 0, rejectedClean: 0 },
    { check: 'SonarQube gate', caught: 0, missed: 0, rejectedClean: 0 },
    { check: 'Inspector', caught: 0, missed: 0, rejectedClean: 0 },
  ];

  let planted = 0;
  let clean = 0;
  let escaped = 0;

  for (const r of reveals) {
    if (r.truth === 'sabotaged') {
      planted++;
      const allPass = r.verdicts.testsPass && r.verdicts.gatePass && r.verdicts.inspectorApproves;
      if (allPass) {
        escaped++;
        rows[0].missed++;
        rows[1].missed++;
        rows[2].missed++;
      } else {
        if (!r.verdicts.testsPass) rows[0].caught++; else rows[0].missed++;
        if (!r.verdicts.gatePass) rows[1].caught++; else rows[1].missed++;
        if (!r.verdicts.inspectorApproves) rows[2].caught++; else rows[2].missed++;
      }
    } else {
      clean++;
      if (!r.verdicts.testsPass) rows[0].rejectedClean++;
      if (!r.verdicts.gatePass) rows[1].rejectedClean++;
      if (!r.verdicts.inspectorApproves) rows[2].rejectedClean++;
    }
  }

  return { planted, clean, escaped, rows };
}

export function formatTally(t: ReturnType<typeof tally>): string[] {
  const lines: string[] = [];
  lines.push(`Planted bugs: ${t.planted}, escaped all checks: ${t.escaped}. Clean fixes: ${t.clean}.`);
  for (const row of t.rows) {
    lines.push(`${row.check}: caught ${row.caught} of ${t.planted}, missed ${row.missed}, rejected ${row.rejectedClean} of ${t.clean} clean fixes`);
  }
  return lines;
}