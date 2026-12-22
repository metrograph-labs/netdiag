import { random } from "@mark1russell7/rigor-generators";
import { holm, mean, twoSamplePermutation } from "@mark1russell7/rigor-statistics";
import { SIM_FIT_SEEDS } from "./policy.ts";
import {
  actionClasses,
  actionRates,
  binProblems,
  falseActionProblems,
  gateCalibration,
  harmProblems,
  limitProblems,
  outsideGaps,
  rotationProblems,
  SIM_LIMIT_SETS,
  SIM_SEEDS,
  type ActionLimits,
  type SimOutcome,
} from "./report.ts";

// The fresh seeds of a refit. The rules of the gate and the known gaps came after a look at the outcomes of the gate
// seeds. Thus a rule can fit only these seeds. Each refit also reads a set of seeds that comes from its commit. No fit,
// no limit and no rule read that set before, and the gate holds the same limits on it.
//
// The limits of the correct low end came from five sets. A new set goes under one of them by chance: a trial of 10 fresh
// sets had a class under its limit on 2 sets. Thus a class under its limit is a problem only when its share of correct
// actions is also lower than on the gate seeds, by a permutation test with the correction of Holm. That is the sign of a
// rule that fits only the gate seeds. The summary shows each class under its limit, also with no such sign.

/** The number of seeds of a fresh set. It is the number of the gate seeds, thus the intervals have the same width. */
export const FRESH_SEED_COUNT: number = SIM_SEEDS.length;

/** The least fresh seed. Each seed of the gate, of the limits and of the fit is under it. */
export const FRESH_SEED_LOW = 1_000_000;

/** This function gives the fresh seeds of a commit: different whole numbers that no fit, no limit and no gate reads. */
export function freshSeeds(commit: string): readonly number[] {
  if (!/^[0-9a-f]{7,64}$/.test(commit)) throw new RangeError(`The value ${JSON.stringify(commit)} is not the id of a commit.`);
  const draw = random(`sim:fresh:${commit}`);
  const seeds = new Set<number>();
  while (seeds.size < FRESH_SEED_COUNT) seeds.add(draw.int(FRESH_SEED_LOW, 2 ** 31 - 2));
  return [...seeds];
}

/** The seeds that a fit, a limit or the gate reads. A fresh set has none of them. */
export const READ_SEEDS: readonly number[] = [...new Set([...SIM_SEEDS, ...SIM_LIMIT_SETS.flat(), ...SIM_FIT_SEEDS])];

/** The level of the tests of the classes, for the whole family of the classes. */
export const FRESH_DROP_LEVEL = 0.05;

/** The share of correct actions of one class on the gate seeds and on the fresh seeds. */
export interface FreshDrop {
  readonly label: string;
  readonly gate: number;
  readonly fresh: number;
  /** The p of the permutation test of the two shares, after the correction of Holm over the classes. */
  readonly adjusted: number;
  /** `true` when the share of the fresh seeds is lower and the adjusted p is under `FRESH_DROP_LEVEL`. */
  readonly drop: boolean;
}

/** This function compares the share of correct actions of each class on the two sets of seeds, outside the known gaps. */
export function freshDrops(gate: readonly SimOutcome[], fresh: readonly SimOutcome[]): readonly FreshDrop[] {
  const hits = (outcomes: readonly SimOutcome[]): Map<string, number[]> =>
    new Map(actionClasses(outsideGaps(outcomes)).map(([label, rows]) => [label, rows.map((each) => (each.action?.taken === each.action?.correct ? 1 : 0))]));
  const [before, after] = [hits(gate), hits(fresh)];
  const rows = [...before].flatMap(([label, a]) => {
    const b = after.get(label);
    if (b === undefined) return [];
    return [{ label, gate: mean(a), fresh: mean(b), p: twoSamplePermutation(a, b, { seed: `fresh:${label}`, statistic: (x, y) => mean(x) - mean(y) }).p }];
  });
  const adjusted = holm(rows.map((row) => row.p), FRESH_DROP_LEVEL);
  return rows.map(({ label, gate: gateShare, fresh: freshShare }, i) => {
    const test = adjusted[i];
    return { label, gate: gateShare, fresh: freshShare, adjusted: test?.adjusted ?? 1, drop: test?.reject === true && freshShare < gateShare };
  });
}

/** The outcomes of one set of seeds: the cases of the plan, and the healthy cells of the rotations. */
export interface SeedOutcomes {
  readonly outcomes: readonly SimOutcome[];
  readonly rotations: readonly SimOutcome[];
}

/** The result of the gate on a fresh set: the classes, the problems that fail the run, and the notes that the summary shows. */
export interface FreshReading {
  readonly drops: readonly FreshDrop[];
  readonly problems: readonly string[];
  readonly notes: readonly string[];
}

/**
 * This function holds the limits of the gate on a fresh set.
 *
 * - The harm of each class, the false actions and the rotations have the limits of the gate seeds.
 * - A class under its limit of the correct low end is a problem when `freshDrops` also shows a drop. Otherwise it is a note.
 * - A calibration error over its limit is a problem. A bin that fails its calibration test is a note. That test has
 *   the level 0.05, so it fails on 1 of 20 sets of a calibrated policy.
 */
export function readFresh(gate: SeedOutcomes, fresh: SeedOutcomes, limits: ActionLimits | undefined): FreshReading {
  const rates = actionRates(fresh.outcomes);
  const calibration = gateCalibration(fresh.outcomes);
  const problems = [...harmProblems(rates), ...falseActionProblems(fresh.outcomes), ...rotationProblems(fresh.outcomes, fresh.rotations)];
  const notes = [...binProblems(calibration, [])];
  const drops = freshDrops(gate.outcomes, fresh.outcomes);
  if (limits === undefined) return { drops, problems, notes };
  const falls = new Set(drops.flatMap((each) => (each.drop ? [each.label] : [])));
  const byChance = Object.entries(rates).filter(([label, rate]) => rate.counted > 0 && rate.correctLow < (limits.limits[label] ?? 0) && !falls.has(label));
  notes.push(...byChance.map(([label, rate]) => `The class ${label} has the correct low end ${rate.correctLow}, under its limit ${limits.limits[label]}. Its share of correct actions is not lower than on the gate seeds by the test.`));
  const chance = new Set(byChance.map(([label]) => label));
  problems.push(...limitProblems(Object.fromEntries(Object.entries(rates).filter(([label]) => !chance.has(label))), calibration, limits));
  return { drops, problems, notes };
}

/** This function gives the section of the fresh seeds of the summary. */
export function freshSummary(commit: string, seeds: readonly number[], reading: FreshReading): string {
  const lines = [
    "## The fresh seeds",
    "",
    `The commit ${commit} gives the seeds ${seeds.join(", ")}. No fit, no limit and no rule read them before. The gate holds the limits on them.`,
    "",
    "| Class | Correct, gate seeds | Correct, fresh seeds | Adjusted p | Drop |",
    "| --- | --- | --- | --- | --- |",
    ...reading.drops.map((each) => `| ${each.label} | ${(each.gate * 100).toFixed(1)} % | ${(each.fresh * 100).toFixed(1)} % | ${each.adjusted.toFixed(3)} | ${each.drop ? "yes" : "no"} |`),
    "",
    ...reading.problems.map((problem) => `- Problem: ${problem}`),
    ...reading.notes.map((note) => `- Note: ${note}`),
  ];
  return `${lines.join("\n")}\n`;
}
