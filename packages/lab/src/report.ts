import { ALIKE_EPSILON, ALIKE_MARGIN, bandProblems, scoreLab, scoredCause, type AlikeBand, type Catalog, type LabGate, type LabRecord, type LabScore } from "@mark1russell7/netdiag";
import type { CaseRun } from "./run.ts";

/** The result of a lab: the score of the reads, and the runs with no read. */
export interface LabReport {
  readonly rounds: number;
  readonly cases: number;
  readonly records: readonly LabRecord[];
  readonly noReads: readonly Extract<CaseRun, { status: "no-read" }>[];
  /** The count of the runs with more than one visit of their case. */
  readonly revisited: number;
  /** The score is absent when the lab has no read. */
  readonly score: LabScore | undefined;
  /** The problems of the score: records that do not fit the catalog, or a cause in the band around the alike bound. */
  readonly problems: readonly string[];
}

/**
 * This function scores the reads of a lab, and keeps the runs with no read. A cause in the band around the alike bound
 * is a problem (refer to `bandProblems`).
 */
export function labReport(catalog: Catalog, runs: readonly CaseRun[], rounds: number, cases: number): LabReport {
  const records: LabRecord[] = [];
  const noReads: Extract<CaseRun, { status: "no-read" }>[] = [];
  for (const run of runs) {
    if (run.status === "read") records.push(run.record);
    else noReads.push(run);
  }
  const revisited = runs.filter((run) => run.visits > 1).length;
  if (records.length === 0) return { rounds, cases, records, noReads, revisited, score: undefined, problems: [] };
  const score = scoreLab(catalog, records);
  return score.tag === "ok"
    ? { rounds, cases, records, noReads, revisited, score: score.value, problems: bandProblems(score.value.band) }
    : { rounds, cases, records, noReads, revisited, score: undefined, problems: score.error };
}

/** This function gives a part from 0 to 1 as a whole percent, or a dash for no value. */
export const percent = (x: number | undefined): string => (x === undefined ? "–" : `${(100 * x).toFixed(0)}%`);

/**
 * This function gives the gate as lines of Markdown: a heading with the result, and a table of the verdicts. `column` is
 * the heading of the first column. `support` is the heading of the column of the counts.
 */
export function gateLines(gate: LabGate, column = "Hypothesis", support = "Cases"): string[] {
  const lines = [`### The gate: ${gate.pass ? "pass" : "fail"}`, "", `| ${column} | Bar | Lower bound | ${support} | Status |`, "| --- | ---: | ---: | ---: | --- |"];
  for (const v of gate.verdicts) lines.push(`| \`${v.hypothesis}\` | ${percent(v.bar)} | ${percent(v.low)} | ${v.support} | ${v.status} |`);
  lines.push("");
  return lines;
}

/** A class of the catalog that a lab cannot make yet, and the change that it waits for. */
export interface LaterClass {
  readonly hypothesis: string;
  readonly reason: string;
}

/** The options of the Markdown report of a lab. */
export interface ReportOptions {
  /** The heading of the report. The default is `The loopback lab`. */
  readonly title?: string | undefined;
  /** The classes that the lab cannot make yet. The report shows them with no bar. */
  readonly later?: readonly LaterClass[] | undefined;
}

/**
 * This function gives the extremes of the distances around the truths as one line of Markdown, with the empty band that
 * the gate holds.
 */
export function bandLine(band: AlikeBand): string {
  const count = band.alike === 1 ? "1 record has an alike cause" : `${String(band.alike)} records have an alike cause`;
  const inner = band.innerCase === undefined ? "No record has an alike cause" : `${count}. The largest distance of an alike cause is ${band.inner.toExponential(2)} (\`${band.innerCase}\`)`;
  const outer = band.outer === undefined ? "no record has another cause" : `the smallest distance of another cause is ${band.outer.toExponential(3)} (\`${band.outerCase ?? "?"}\` to \`${band.nearest ?? "?"}\`)`;
  return `${inner}, and ${outer}. The gate holds the band from ${(ALIKE_EPSILON / ALIKE_MARGIN).toExponential(0)} to ${(ALIKE_EPSILON * ALIKE_MARGIN).toExponential(0)} empty.`;
}

/** This function gives the report as Markdown, for the summary of a CI run. */
export function reportMarkdown(report: LabReport, gate?: LabGate, options: ReportOptions = {}): string {
  const lines = [`## ${options.title ?? "The loopback lab"}`, ""];
  const reads = report.records.length;
  const revisited = report.revisited > 0 ? ` ${report.revisited} runs visited their case again, because a visit did not show each sign.` : "";
  lines.push(`${report.cases} cases, ${report.rounds} rounds: ${reads} reads and ${report.noReads.length} runs with no read.${revisited}`, "");
  const score = report.score;
  if (score !== undefined) {
    lines.push(`Catalog ${score.catalog}. Accuracy ${percent(score.correct / score.n)} (${score.correct} of ${score.n}), 95% interval ${percent(score.accuracy.low)} to ${percent(score.accuracy.high)}. Brier score ${score.brier?.toFixed(3) ?? "–"}.`, "");
    lines.push(bandLine(score.band), "");
    lines.push("| Hypothesis | Cases | Hits | Recall | 95% interval | Precision |", "| --- | ---: | ---: | ---: | --- | ---: |");
    for (const row of score.classes.filter((c) => c.support > 0 || c.predicted > 0)) {
      lines.push(`| \`${row.label}\` | ${row.support} | ${row.hits} | ${percent(row.recall)} | ${percent(row.recallInterval.low)} to ${percent(row.recallInterval.high)} | ${percent(row.precision)} |`);
    }
    lines.push("");
    const wrong = report.records.filter((record) => scoredCause(record) !== record.truth);
    if (wrong.length > 0) {
      lines.push("### Wrong diagnoses", "");
      for (const record of wrong) lines.push(`- \`${record.case}\`: \`${record.truth}\` got \`${record.predicted}\` (rank of the truth: ${record.rank}).`);
      lines.push("");
    }
    const alike = report.records.filter((record) => record.predicted !== record.truth && scoredCause(record) === record.truth);
    if (alike.length > 0) {
      lines.push("### Hits of causes with the same facts", "");
      for (const record of alike) {
        const set = [record.truth, ...(record.alike ?? [])];
        const names = set.map((id) => `\`${id}\``).join(", ");
        lines.push(`- \`${record.case}\`: \`${record.truth}\` got \`${record.predicted}\`. The causes ${names} have the same facts in this world, and no other cause is before the truth.`);
      }
      lines.push("");
    }
  }
  for (const problem of report.problems) lines.push(`- The score has a problem: ${problem}`);
  if (report.noReads.length > 0) {
    lines.push("### No reads", "");
    for (const run of report.noReads) lines.push(`- \`${run.case}#${run.round}\`: ${run.reason}`);
    lines.push("");
  }
  if (gate !== undefined) lines.push(...gateLines(gate));
  const later = options.later ?? [];
  if (later.length > 0) {
    lines.push("### Later: the classes with no case and no bar", "");
    for (const each of later) lines.push(`- \`${each.hypothesis}\`: ${each.reason}`);
    lines.push("");
  }
  return lines.join("\n");
}
