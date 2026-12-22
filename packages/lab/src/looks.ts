import type { LabBars } from "@mark1russell7/netdiag";
import { err, ok, type Result } from "@mark1russell7/optional";
import { poissonBinomial, wilson } from "@mark1russell7/rigor-statistics";

// The looks of a gate. A gate with few reads fails a clean lab too frequently: with 5 reads and a bar of 0.565, one miss
// fails the gate. Thus a case that is below its bar at a look gets more reads, up to its last look. This module gives
// the looks that a case needs for a stated false-fail rate. It also gives the exact rates of a plan of looks.

/** The hit rate of a clean case. The gate must pass a case with this hit rate, or with a higher one. */
export const CLEAN_RATE = 0.95;
/** The largest false-fail rate of one gate: the chance that the gate fails when each case has the hit rate `CLEAN_RATE`. */
export const FALSE_FAIL_LIMIT = 0.01;
/** The most looks of a case. A bar that needs more looks is too near the clean rate, and it is an error. */
export const MOST_LOOKS = 10;

/** This function gives the fewest hits in `reads` reads with a lower end of the Wilson interval at the bar or above it. Without such a count, it gives `undefined`. */
export function hitsNeeded(reads: number, bar: number): number | undefined {
  for (let hits = 0; hits <= reads; hits++) if (wilson(hits, reads).low >= bar) return hits;
  return undefined;
}

/**
 * The decision of a gate on a case at one look.
 *
 * - `pass`: the lower end of the hit rate is the bar or more. The case gets no more reads.
 * - `fail`: the case is at its last look, or its hits cannot get to the need of a later look.
 * - `more`: the case gets the reads of the next look.
 */
export type LookDecision = "pass" | "fail" | "more";

/** This function decides a case after `reads` reads with `hits` hits. `looks` has the count of reads at each look, in ascending order. */
export function lookDecision(hits: number, reads: number, looks: readonly number[], bar: number): LookDecision {
  const need = hitsNeeded(reads, bar);
  if (need !== undefined && hits >= need) return "pass";
  const possible = looks.some((look) => {
    const later = look > reads ? hitsNeeded(look, bar) : undefined;
    return later !== undefined && hits + look - reads >= later;
  });
  return possible ? "more" : "fail";
}

/** The exact rates of a plan of looks for a case with one true hit rate. */
export interface LookRates {
  /** The chance that the gate passes the case. */
  readonly pass: number;
  /** The chance that the gate fails the case. For a clean case, it is the false-fail rate. */
  readonly fail: number;
  /** The mean count of the reads of the case. */
  readonly reads: number;
}

/**
 * This function gives the exact rates of a plan of looks for a case with the hit rate `rate`. The reads are independent.
 * The function follows the chance of each count of hits from look to look, with the decisions of `lookDecision`.
 */
export function lookRates(looks: readonly number[], bar: number, rate: number): LookRates {
  let open = new Map<number, number>([[0, 1]]);
  let before = 0;
  let pass = 0;
  let fail = 0;
  let mean = 0;
  for (const look of looks) {
    const step = poissonBinomial(Array.from({ length: look - before }, () => rate));
    const next = new Map<number, number>();
    for (const [hits, chance] of open) {
      mean += chance * (look - before);
      step.forEach((each, more) => next.set(hits + more, (next.get(hits + more) ?? 0) + chance * each));
    }
    open = new Map();
    for (const [hits, chance] of next) {
      const decision = lookDecision(hits, look, looks, bar);
      if (decision === "pass") pass += chance;
      else if (decision === "fail") fail += chance;
      else open.set(hits, chance);
    }
    before = look;
  }
  return { pass, fail, reads: mean };
}

/** The options of `looksFor`. */
export interface LooksOptions {
  /** The count of the reads between two looks. */
  readonly step: number;
  /** The largest false-fail rate of the case. */
  readonly limit: number;
  /** The hit rate of a clean case. The default is `CLEAN_RATE`. */
  readonly clean?: number | undefined;
}

/**
 * This function gives the looks of a case: the fewest looks with a false-fail rate at the limit or below it. A bar that
 * `MOST_LOOKS` looks cannot hold is an error, because more reads do not correct such a bar.
 */
export function looksFor(bar: number, options: LooksOptions): Result<readonly number[], string> {
  const clean = options.clean ?? CLEAN_RATE;
  const looks: number[] = [];
  while (looks.length < MOST_LOOKS) {
    looks.push((looks.length + 1) * options.step);
    if (lookRates(looks, bar, clean).fail <= options.limit) return ok(looks);
  }
  return err(`The bar ${bar} needs more than ${MOST_LOOKS * options.step} reads for a false-fail rate of ${options.limit} at the hit rate ${clean}.`);
}

/** The plan of the gate for one case. */
export interface LookPlan {
  readonly case: string;
  readonly bar: number;
  /** The count of the reads at each look, in ascending order. */
  readonly looks: readonly number[];
  /** The false-fail rate of the case at the hit rate `CLEAN_RATE`. */
  readonly falseFail: number;
}

/**
 * This function gives the plan of each case of a gate. `step` is the count of the reads between two looks. The cases
 * share `FALSE_FAIL_LIMIT`: each case gets an equal part of it, so the full gate keeps the limit.
 */
export function lookPlans(bars: LabBars, step: number): Result<readonly LookPlan[], string[]> {
  const entries = Object.entries(bars);
  const plans: LookPlan[] = [];
  const problems: string[] = [];
  for (const [id, bar] of entries) {
    const looks = looksFor(bar, { step, limit: FALSE_FAIL_LIMIT / entries.length });
    if (looks.tag === "err") problems.push(`The case ${id}: ${looks.error}`);
    else plans.push({ case: id, bar, looks: looks.value, falseFail: lookRates(looks.value, bar, CLEAN_RATE).fail });
  }
  return problems.length > 0 ? err(problems) : ok(plans);
}

/** The part of a run that the looks read: its case, and if the run has a read with a hit. */
export interface LookRun {
  readonly case: string;
  readonly status: "read" | "no-read";
  readonly hit?: boolean | undefined;
}

/**
 * This function starts the rounds of a gate with looks. `visit` starts `rounds` rounds of some cases, from the number
 * `first`. The first look has each case. Each later look has only the cases with the decision `more`.
 *
 * A run with no read stops the looks. More reads do not make a lab with no read good, and they do not make it pass.
 */
export async function visitLooks<C extends { readonly id: string }, R extends LookRun>(
  cases: readonly C[],
  plans: readonly LookPlan[],
  step: number,
  visit: (cases: readonly C[], first: number, rounds: number) => Promise<readonly R[]>,
): Promise<R[]> {
  const runs: R[] = [];
  let open = cases;
  for (let first = 0; open.length > 0; first += step) {
    runs.push(...(await visit(open, first, step)));
    if (runs.some((run) => run.status === "no-read")) break;
    open = open.filter((each) => {
      const plan = plans.find((one) => one.case === each.id);
      const mine = runs.filter((run) => run.case === each.id);
      return plan !== undefined && lookDecision(mine.filter((run) => run.hit === true).length, mine.length, plan.looks, plan.bar) === "more";
    });
  }
  return runs;
}

/**
 * This function gives the runs of the first look. New bars come from these runs only. The later looks have only the cases
 * with a miss, so their reads raise the bar of a weak case.
 */
export function firstLook<R extends { readonly round: number }>(runs: readonly R[], step: number): R[] {
  return runs.filter((run) => run.round < step);
}

const rateText = (rate: number): string => `${(100 * rate).toFixed(2)}%`;

/** This function gives the plan of the looks as lines of Markdown: the rates of the full gate, and a table of the cases. */
export function lookLines(plans: readonly LookPlan[]): string[] {
  const gate = 1 - plans.reduce((chance, plan) => chance * (1 - plan.falseFail), 1);
  const lines = ["### The looks of the gate", ""];
  lines.push(`A clean run fails this gate in ${rateText(gate)} of the runs, when the hit rate of each case is ${rateText(CLEAN_RATE)}. The limit is ${rateText(FALSE_FAIL_LIMIT)}.`, "");
  lines.push("| Case | Bar | Reads at each look | False-fail rate |", "| --- | ---: | --- | ---: |");
  for (const plan of plans) lines.push(`| \`${plan.case}\` | ${plan.bar} | ${plan.looks.join(", ")} | ${rateText(plan.falseFail)} |`);
  lines.push("");
  return lines;
}
