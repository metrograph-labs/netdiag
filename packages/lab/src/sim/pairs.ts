import { diagnose, readEvidence, STANDARD_CATALOG, type Catalog } from "@mark1russell7/netdiag";
import { random } from "@mark1russell7/rigor-generators";
import { wilson } from "@mark1russell7/rigor-statistics";
import { faults, NO_FAULT, PAIR_RULES, termClasses, termNeeds, type FaultTerm } from "../grammar.ts";
import { classTerms, SIM_CLASSES, type SimCase } from "./cases.ts";
import type { Medium } from "./network.ts";
import { simVisit } from "./world.ts";

// Two independent faults at one time, on the simulated world (ND-17, the layer E0). A bar of a class is from cases with
// one fault. A real network can have two, and the catalog has no hypothesis for two faults. Thus this score examines the
// ranking: the first cause must be one of the two faults. When a person repairs that fault, the next check has one fault.
// A pair that a rule of `PAIR_RULES` makes into one fault is not here. The plan of `simCases` has those pairs.

/** The seeds of the pairs. The bars use the seeds 1 to 5, and the fits use the seeds 101 to 125. Thus no plan is shared. */
export const PAIR_SEEDS: readonly number[] = [201, 202, 203, 204, 205];

/** The number of cases of each pair of classes in the plan of one seed. */
export const CASES_PER_PAIR = 2;

/** One case with two independent faults. `classes` has the class of each fault, in their sorted order. */
export interface PairCase extends SimCase {
  readonly classes: readonly [string, string];
}

/** The classes of the pairs: each class of the simulated world that one fault gives. */
export const PAIR_CLASSES: readonly string[] = SIM_CLASSES.filter((label) => label !== NO_FAULT && !PAIR_RULES.some((rule) => rule.label === label));

/** Each pair of two different classes of `PAIR_CLASSES`, in their sorted order. */
export const CLASS_PAIRS: readonly (readonly [string, string])[] = [...PAIR_CLASSES].sort().flatMap((first, index, all) => all.slice(index + 1).map((second) => [first, second] as const));

/**
 * This function gives the plan of the pairs of one seed. The two terms of a case come from the draws of their classes, so
 * the bands of the simulated world apply to each fault. A pair of terms that a rule makes into one fault is not used.
 */
export function pairCases(seed: number, n: number = CASES_PER_PAIR): readonly PairCase[] {
  // a class is in one pair with each other class. A rule can refuse a term, so each class has two times the terms that it needs
  const terms = new Map<string, FaultTerm[]>(PAIR_CLASSES.map((label) => [label, [...classTerms(label, seed, 2 * n * (PAIR_CLASSES.length - 1))]]));
  const take = (label: string): FaultTerm => {
    const term = terms.get(label)?.shift();
    if (term === undefined) throw new RangeError(`The class ${label} has too few terms for the pairs of the seed ${seed}.`);
    return term;
  };
  const cases: PairCase[] = [];
  for (const [first, second] of CLASS_PAIRS) {
    const draw = random(`sim:${seed}:${first}+${second}:world`);
    for (let index = 1; index <= n; index += 1) {
      let term = faults(take(first), take(second));
      while (termClasses(term).length !== 2) term = faults(take(first), take(second));
      const needs = termNeeds(term);
      const medium: Medium = needs.includes("wifi") || draw.chance(0.5) ? "wifi" : "wired";
      const ipv6 = needs.includes("ipv6") || draw.chance(0.5);
      const id = `${first}+${second}#${index}`;
      cases.push({ id, truth: first, classes: [first, second], signs: [], term, medium, ipv6, history: "unknown", logs: false, seed: `sim:${seed}:${id}` });
    }
  }
  return cases;
}

/**
 * The result of one case with two faults.
 *
 * - `both`: the first two causes are the two faults.
 * - `one`: the first cause is one of the two faults.
 * - `none`: the first cause is no fault. The person then repairs nothing, and the faults stay.
 * - `wrong`: the first cause is a different fault, or the unknown cause.
 * - `no-read`: a probe did not end, or a fault gave no sign in each visit.
 */
export type PairResult = "both" | "one" | "none" | "wrong" | "no-read";

/** The result of one case, with its first two causes. */
export interface PairOutcome {
  readonly seed: number;
  readonly case: PairCase;
  readonly result: PairResult;
  readonly causes: readonly string[];
  readonly problems: readonly string[];
}

/** This function gives the result of a ranking of causes for two faults. */
export function pairResult(classes: readonly [string, string], causes: readonly string[]): PairResult {
  const [first, second] = causes;
  if (first === undefined) return "no-read";
  if (!classes.includes(first)) return first === NO_FAULT ? "none" : "wrong";
  return second !== undefined && classes.includes(second) ? "both" : "one";
}

/** This function visits each case of the plans of the seeds, and gives the result of each case. */
export async function pairRuns(seeds: readonly number[] = PAIR_SEEDS, catalog: Catalog = STANDARD_CATALOG, n: number = CASES_PER_PAIR): Promise<readonly PairOutcome[]> {
  const outcomes: PairOutcome[] = [];
  for (const seed of seeds) {
    for (const each of pairCases(seed, n)) {
      const { visit } = await simVisit(each);
      const problems = visit.status === "visited" ? visit.problems : [visit.reason];
      const read = visit.status === "visited" && problems.length === 0;
      const causes = read ? diagnose(catalog, readEvidence(visit.facts, visit.read).evidence).causes.slice(0, 2).map((cause) => cause.id) : [];
      outcomes.push({ seed, case: each, result: pairResult(each.classes, causes), causes, problems });
    }
  }
  return outcomes;
}

/** The counts of the pairs of one class: the cases with a read, and the cases of each result. */
export interface PairRate {
  readonly cases: number;
  readonly both: number;
  /** The cases with one of the two faults as the first cause. The cases of `both` are a part of them. */
  readonly found: number;
  readonly none: number;
  readonly wrong: number;
  /** The low end of the 95 % Wilson interval of `found`, rounded down to 3 places. */
  readonly foundLow: number;
}

/** This function gives the counts of a list of outcomes. A case with no read is not in the counts. */
export function pairRate(outcomes: readonly PairOutcome[]): PairRate {
  const count = (...results: readonly PairResult[]): number => outcomes.filter((each) => results.includes(each.result)).length;
  const cases = outcomes.length - count("no-read");
  const found = count("both", "one");
  return { cases, both: count("both"), found, none: count("none"), wrong: count("wrong"), foundLow: cases === 0 ? 0 : Math.floor(wilson(found, cases).low * 1000) / 1000 };
}

/** The counts of all pairs, and the counts of the pairs of each class. */
export interface PairRates {
  readonly all: PairRate;
  readonly classes: Readonly<Record<string, PairRate>>;
}

/** This function gives the counts of the outcomes, for all pairs and for the pairs of each class. */
export function pairRates(outcomes: readonly PairOutcome[]): PairRates {
  return { all: pairRate(outcomes), classes: Object.fromEntries(PAIR_CLASSES.map((label) => [label, pairRate(outcomes.filter((each) => each.case.classes.includes(label)))])) };
}

/** A pair of classes with 2 or more cases where the first cause is not one of the two faults. */
export interface WeakPair {
  readonly classes: readonly [string, string];
  readonly cases: number;
  readonly missed: number;
  /** The first causes of the missed cases, with their counts. */
  readonly causes: Readonly<Record<string, number>>;
}

/** The fewest missed cases of a weak pair. One miss in 10 cases can be chance. */
export const WEAK_PAIR_MISSES = 2;

/** This function gives the weak pairs of the outcomes, from the most missed cases. */
export function weakPairs(outcomes: readonly PairOutcome[]): readonly WeakPair[] {
  const weak: WeakPair[] = [];
  for (const classes of CLASS_PAIRS) {
    const mine = outcomes.filter((each) => each.result !== "no-read" && each.case.classes[0] === classes[0] && each.case.classes[1] === classes[1]);
    const missed = mine.filter((each) => each.result === "none" || each.result === "wrong");
    if (missed.length < WEAK_PAIR_MISSES) continue;
    const causes: Record<string, number> = {};
    for (const { causes: [first] } of missed) if (first !== undefined) causes[first] = (causes[first] ?? 0) + 1;
    weak.push({ classes, cases: mine.length, missed: missed.length, causes });
  }
  return weak.sort((a, b) => b.missed - a.missed);
}

/**
 * The lowest `foundLow` of a class. The worst class of the first run is `ipv6.broken`, with 177 of 190 cases and a low end
 * of 0.886. The limit is that value, rounded down to a multiple of 0.05.
 */
export const PAIR_FOUND_LIMIT = 0.85;

/** This function gives a problem for each case with no read, and for each class under `PAIR_FOUND_LIMIT`. */
export function pairProblems(outcomes: readonly PairOutcome[]): readonly string[] {
  const problems = outcomes.filter((each) => each.result === "no-read").map((each) => `The seed ${each.seed}, the pair ${each.case.id}: ${each.problems.join(" ")}`);
  for (const [label, rate] of Object.entries(pairRates(outcomes).classes)) {
    if (rate.foundLow < PAIR_FOUND_LIMIT) problems.push(`The pairs of ${label}: the first cause is one of the two faults in ${rate.found} of ${rate.cases} cases. The low end ${rate.foundLow} is under ${PAIR_FOUND_LIMIT}.`);
  }
  return problems;
}

/** This function gives the text of the file `bars/pairs.json`: the counts of each class and the weak pairs. */
export function pairsText(outcomes: readonly PairOutcome[]): string {
  return `${JSON.stringify({ ...pairRates(outcomes), weak: weakPairs(outcomes) }, null, 2)}\n`;
}

/** This function gives the section of the pairs in the summary of the sim command, in Markdown. */
export function pairSummary(outcomes: readonly PairOutcome[]): string {
  const { all, classes } = pairRates(outcomes);
  const row = (label: string, rate: PairRate): string => `| ${label} | ${rate.cases} | ${rate.found} | ${rate.foundLow} | ${rate.both} | ${rate.none} | ${rate.wrong} |`;
  return [
    "## Two faults at one time",
    "",
    `Each case has two independent faults of different classes, with ${CASES_PER_PAIR} cases of each of the ${CLASS_PAIRS.length} pairs in each seed. The score examines if the first cause is one of the two faults.`,
    "",
    "| Class | Cases | First cause correct | Low end | First two causes correct | No fault | Wrong |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    row("all", all),
    ...Object.entries(classes).map(([label, rate]) => row(`\`${label}\``, rate)),
    "",
    "The weak pairs:",
    "",
    ...weakPairs(outcomes).map((each) => `- \`${each.classes.join("` and `")}\`: ${each.missed} of ${each.cases} missed, as ${Object.entries(each.causes).map(([cause, count]) => `\`${cause}\` (${count})`).join(", ")}.`),
    "",
  ].join("\n");
}
