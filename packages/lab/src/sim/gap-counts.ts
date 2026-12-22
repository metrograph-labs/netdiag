import type { SimOutcome } from "./report.ts";
import { gapOf, SIM_GAPS, type SimGap } from "./gaps.ts";

// The counts of the known gaps. The gate holds the cases of each gap at or under its count. The counts are in a file of
// their own, `bars/gap-counts.json`, and the gate of a pull request reads that file from the base branch. Thus a pull
// request cannot raise a count and use the larger count in the same run. A raise needs a pull request of its own that
// changes only this file, with its reason.

/** The path of the counts of the known gaps in the repository. */
export const GAP_COUNTS_PATH = "packages/lab/bars/gap-counts.json";

/** The count of the cases of one known gap on the gate seeds, and the reason of its last raise. */
export interface GapCount {
  readonly id: string;
  readonly cases: number;
  readonly reason: string;
}

/** This function gives the text of the file of the counts. */
export function gapCountsText(counts: readonly GapCount[]): string {
  return `${JSON.stringify(counts, null, 2)}\n`;
}

/** This function gives the number of cases of one gap in the outcomes. */
function casesOf(outcomes: readonly SimOutcome[], gap: SimGap, gaps: readonly SimGap[]): number {
  return outcomes.filter((each) => gapOf(each.case, gaps) === gap).length;
}

/**
 * This function gives a problem for each known gap with more cases than its count. With no counts, the gate cannot read
 * the size of a gap, thus each gap with a case gives a problem.
 */
export function gapSizeProblems(outcomes: readonly SimOutcome[], counts: readonly GapCount[] | undefined, gaps: readonly SimGap[] = SIM_GAPS): readonly string[] {
  const problems: string[] = [];
  for (const gap of gaps) {
    const cases = casesOf(outcomes, gap, gaps);
    const count = counts?.find((each) => each.id === gap.id)?.cases;
    if (cases === 0) continue;
    if (counts === undefined) problems.push(`The gate has no counts of the gaps, thus it cannot read the size of the gap ${gap.id} (${cases} cases).`);
    else if (count === undefined) problems.push(`The gap ${gap.id} is new, with ${cases} cases. First add its count to ${GAP_COUNTS_PATH} in a pull request of its own, with the reason.`);
    else if (cases > count) problems.push(`The gap ${gap.id} has ${cases} cases of the gate seeds, over its count ${count}. The size of a gap can only fall.`);
  }
  return problems;
}

/**
 * This function gives the counts after a run: the lower number of the count and of the cases of each gap. It does not
 * raise a count, and it adds no gap. A gap that is not in the list any more loses its count.
 */
export function loweredCounts(outcomes: readonly SimOutcome[], counts: readonly GapCount[], gaps: readonly SimGap[] = SIM_GAPS): readonly GapCount[] {
  return counts.flatMap((each) => {
    const gap = gaps.find((one) => one.id === each.id);
    return gap === undefined ? [] : [{ ...each, cases: Math.min(each.cases, casesOf(outcomes, gap, gaps)) }];
  });
}

/**
 * This function gives a problem for each raise of a count, or for each new count, in a change that also changes other
 * files. A raise with no reason of its own also gives a problem.
 *
 * @param base - The counts of the base branch.
 * @param branch - The counts of the branch.
 * @param changed - The paths of the files that the branch changes, from the root of the repository.
 */
export function gapRaiseProblems(base: readonly GapCount[], branch: readonly GapCount[], changed: readonly string[]): readonly string[] {
  const others = changed.filter((path) => path !== GAP_COUNTS_PATH);
  return branch.flatMap((each) => {
    const before = base.find((one) => one.id === each.id);
    if (before !== undefined && each.cases <= before.cases) return [];
    const raise = `The count of the gap ${each.id} goes from ${before?.cases ?? "no count"} to ${each.cases}.`;
    const problems: string[] = [];
    if (others.length > 0) problems.push(`${raise} A raise needs a pull request of its own that changes only ${GAP_COUNTS_PATH}, and this one also changes ${others.length} other files.`);
    if (each.reason.trim() === "" || each.reason === before?.reason) problems.push(`${raise} Write its reason in the field "reason".`);
    return problems;
  });
}

/** This function starts a program and gives its result. It is the function `runCommand` of `@procedures/shell`. */
export type RunGit = (command: string, options: { readonly args: string[]; readonly cwd: string }) => Promise<{ readonly success: boolean; readonly stdout: string; readonly stderr: string }>;

/** The counts of the base branch, and the files that the branch changes. A base with no file of the counts has no counts. */
export interface GapBase {
  readonly counts: readonly GapCount[] | undefined;
  readonly changed: readonly string[];
}

/** This function reads the counts of the known gaps from a commit of the base branch, and the files that differ from it. */
export async function readGapBase(ref: string, cwd: string, run: RunGit): Promise<GapBase> {
  const git = async (...args: string[]): Promise<string> => {
    const result = await run("git", { args, cwd });
    if (!result.success) throw new Error(`The command git ${args[0]} cannot read the base ${ref}: ${result.stderr.trim()}`);
    return result.stdout;
  };
  if (ref.startsWith("-")) throw new RangeError(`The value ${ref} is not a commit.`);
  const file = await git("ls-tree", "--name-only", ref, "--", GAP_COUNTS_PATH);
  const counts = file.trim() === "" ? undefined : (JSON.parse(await git("show", `${ref}:${GAP_COUNTS_PATH}`)) as GapCount[]);
  const changed = (await git("diff", "--name-only", "-z", ref, "HEAD")).split("\0").filter((path) => path !== "");
  return { counts, changed };
}

/** This function gives the section of the counts of the known gaps of the summary. */
export function gapCountSummary(outcomes: readonly SimOutcome[], branch: readonly GapCount[] | undefined, base: GapBase | undefined, gaps: readonly SimGap[] = SIM_GAPS): string {
  const countOfGap = (counts: readonly GapCount[] | undefined, id: string): string => String(counts?.find((each) => each.id === id)?.cases ?? "–");
  const lines = [
    "## The counts of the known gaps",
    "",
    `The gate holds the cases of each gap at the count of ${base?.counts === undefined ? "the branch, because the run has no count of a base" : "the base branch"}. A raise of a count needs a pull request of its own.`,
    "",
    "| Gap | Cases | Count of the base | Count of the branch | Reason of the count |",
    "| --- | --- | --- | --- | --- |",
    ...gaps.map((gap) => `| ${gap.id} | ${casesOf(outcomes, gap, gaps)} | ${countOfGap(base?.counts, gap.id)} | ${countOfGap(branch, gap.id)} | ${branch?.find((each) => each.id === gap.id)?.reason ?? "–"} |`),
  ];
  return `${lines.join("\n")}\n`;
}
