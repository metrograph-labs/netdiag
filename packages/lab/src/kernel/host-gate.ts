import { labGate, scoredCause, type LabBars, type LabGate } from "@mark1russell7/netdiag";
import type { Result } from "@mark1russell7/optional";
import { wilson } from "@mark1russell7/rigor-statistics";
import type { CaseBase, CaseRun } from "../run.ts";
import { HOST_CASES, type HostCase } from "./hosts.ts";

// The gate of the host signs. A diagnosis can name a host fault from other facts or from a prior. For example, a computer
// with no route gives `interface.down` also with no read of its link. The gate of the lab then stays green when the
// probe of the class is off. This gate counts a hit only when the probe of the class gave its sign.

/** This function gives the classes of the host cases that have a sign of their own, in the order of the cases. */
export function hostClasses(cases: readonly HostCase[] = HOST_CASES): readonly string[] {
  return [...new Set(cases.filter((each) => each.own !== undefined).map((each) => each.truth))];
}

/**
 * This function gives the bars of the classes that the cases have. A run with `--no-hosts` has no read of a host class.
 * Without this function, the bar of that class fails the gate for a case that nobody started.
 */
export function barsOfCases(bars: LabBars, cases: readonly CaseBase[]): LabBars {
  const truths = new Set(cases.map((each) => each.truth));
  return Object.fromEntries(Object.entries(bars).filter(([label]) => truths.has(label)));
}

/**
 * This function tells if a run found its host fault with the probe of the class. The diagnosis must name the class, and
 * the evidence must have the sign `own` of the case, at the target or at a reference host.
 */
export function ownHit(labCase: HostCase, run: CaseRun): boolean {
  if (labCase.own === undefined || run.status !== "read" || scoredCause(run.record) !== run.record.truth) return false;
  const sign = labCase.own.evidence;
  return run.evidence.some((each) => each === `${sign}@target` || each === `${sign}@reference`);
}

/**
 * This function gives the gate of the host signs, with the bars of the kernel lab. The recall of a class is the part of its
 * reads that `ownHit` counts, with its Wilson interval. It gives `undefined` when no host class has a bar. A bar that is
 * not from 0 to 1 is an error.
 */
export function hostSignGate(catalog: string, runs: readonly CaseRun[], bars: LabBars, cases: readonly HostCase[] = HOST_CASES): Result<LabGate, string[]> | undefined {
  const own = Object.fromEntries(hostClasses(cases).flatMap((label) => (bars[label] === undefined ? [] : [[label, bars[label]] as const])));
  if (Object.keys(own).length === 0) return undefined;
  const classes = Object.keys(own).map((label) => {
    const mine = cases.filter((each) => each.truth === label);
    const reads = runs.flatMap((run) => {
      const labCase = mine.find((each) => each.id === run.case);
      return labCase === undefined || run.status !== "read" ? [] : [ownHit(labCase, run)];
    });
    return { label, support: reads.length, recallInterval: wilson(reads.filter(Boolean).length, reads.length) };
  });
  return labGate({ catalog, classes }, own);
}
