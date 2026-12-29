import { err, ok, type Result } from "@mark1russell7/optional";
import type { LabBars, LabRecalls } from "@mark1russell7/netdiag";
import { wilson } from "@mark1russell7/rigor-statistics";

// The bars of the gate (ND-7, step 4). The command `bars-main.ts` reads the file `score.json` of each run of one lab,
// and the where cases of the kernel lab (ND-15) write the same file.
// `labBars` of netdiag gives the bars from the recalls of these runs.

/** The file `score.json` of one run of a lab, as `main.ts`, `kernel/main.ts` and `kernel/where-main.ts` write it. */
export interface RunScoreFile {
  readonly score?: LabRecalls | undefined;
  readonly problems?: readonly string[] | undefined;
  readonly noReads?: number | undefined;
}

/**
 * This function gives the score of one run from its file `score.json`. A run with a case with no read, or with
 * problems in its score, gives no bars. A gate that cannot read a case shows no read, not a pass.
 */
export function runScore(name: string, file: RunScoreFile): Result<LabRecalls, string> {
  const noReads = file.noReads ?? 0;
  if (noReads > 0) return err(`The run ${name} has ${noReads} cases with no read.`);
  const problems = file.problems ?? [];
  if (problems.length > 0) return err(`The run ${name} has problems in its score: ${problems.join(" ")}`);
  const score = file.score;
  if (score === undefined || typeof score.catalog !== "string" || !Array.isArray(score.classes)) return err(`The run ${name} has no score.`);
  return ok(score);
}

/** The reads of one class in one run of a lab. */
export interface ClassReads {
  /** The count of the reads with this class as the truth. */
  readonly cases: number;
  /** The count of the reads that the score counts as right. */
  readonly hits: number;
  /** The count of the hits where the first cause is an alike cause: a different cause with the same facts in the lab. */
  readonly alike?: number | undefined;
}

/** The counts of one run of a lab in CI, from the table of its log. */
export interface RecordedRun {
  /** The id of the run in GitHub Actions. */
  readonly run: string;
  readonly commit: string;
  readonly classes: Readonly<Record<string, ClassReads>>;
}

/** A file `bars/<lab>.runs.json`: the runs that gave the bars of the lab. */
export interface RecordedRuns {
  readonly catalog: string;
  readonly runs: readonly RecordedRun[];
}

/**
 * This function gives the recalls of each recorded run, for `labBars`. The interval of a recall is the Wilson interval
 * of its counts, as in `scoreLab`. Thus the bars of a lab are a result of its recorded runs.
 */
export function recordedRecalls(file: RecordedRuns): readonly LabRecalls[] {
  return file.runs.map((run) => ({
    catalog: file.catalog,
    classes: Object.entries(run.classes).map(([label, reads]) => ({ label, support: reads.cases, recallInterval: wilson(reads.hits, reads.cases) })),
  }));
}

const fixed = (value: number): string => value.toFixed(3);

/**
 * This function gives a Markdown table of the bars: the bar and the lower end of the recall in each run. The columns of
 * the runs have numbers, and a list after the table gives the name of each run. `title` is the heading of the table.
 */
export function barsMarkdown(names: readonly string[], scores: readonly LabRecalls[], bars: LabBars, title = "The bars of the gate"): string {
  const lines = [
    `## ${title}`,
    "",
    `The bar of each hypothesis is the least lower end of its recall over ${scores.length} runs, minus the spread of these lower ends.`,
    "",
    `| Hypothesis | Bar | ${scores.map((_, i) => String(i + 1)).join(" | ")} |`,
    `| --- | ---: | ${scores.map(() => "---:").join(" | ")} |`,
  ];
  for (const [hypothesis, bar] of Object.entries(bars)) {
    const lows = scores.map((score) => score.classes.find((each) => each.label === hypothesis)?.recallInterval.low);
    lines.push(`| \`${hypothesis}\` | ${fixed(bar)} | ${lows.map((low) => (low === undefined ? "none" : fixed(low))).join(" | ")} |`);
  }
  lines.push("", ...names.map((name, i) => `${i + 1}. \`${name}\``));
  return `${lines.join("\n")}\n`;
}
