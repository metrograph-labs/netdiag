// The command of the simulated world (ND-17, the layer E0). It fits the policy of the actions on held-out seeds, it
// visits the cases of the seeds of the gate with that policy, and it examines the bars.
//
//   pnpm --filter @netdiag/lab sim [--out <folder>] [--write] [--limits <reason>] [--base <commit>] [--fresh <commit>]
//
// Without --write, the command writes no bars. The exit code is 1 when a file of the bars or the file of
// `STANDARD_POLICY` does not have the values of the runs.
// With --out, the command also writes the summary and the outcome of each case into the folder.
// With --write, a class with no limit of the correct low end gets its first limit from the five seed sets.
// The summary then names the class and the limit, and the PR gives the reason for a low one.
// With --limits, the command writes the limits of the correct low end from five seed sets into
// `bars/action-limits.json`, with the reason. Change the limits only with a reason in the PR.
// With --base, the command reads the counts of the known gaps from that commit, and not from the branch. A branch that
// raises a count then gives a problem, unless it changes only the file of the counts.
// With --fresh, the command also visits a set of seeds that comes from the id of that commit. No fit, limit or rule read
// that set before, and the gate holds the same limits on it.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { runCommand } from "@procedures/shell/command";
import { BARS_FOLDER } from "../worlds.ts";
import { falseActionSummary, fitPolicy, policySource, policySummary, policyText, SIM_FIT_SEEDS, STANDARD_POLICY_FILE } from "./policy.ts";
import {
  actionLimits,
  actionLimitsText,
  actionRates,
  actionsText,
  falseActionProblems,
  barsText,
  binProblems,
  calibrationText,
  classesWithNoLimit,
  firstLimitsSummary,
  gapsText,
  gateCalibration,
  historiesText,
  harmProblems,
  historySummary,
  limitProblems,
  rotationOutcomes,
  rotationProblems,
  SIM_LIMIT_SETS,
  SIM_SEEDS,
  simRuns,
  simSummary,
  withCatalog,
  withNewLimits,
  type ActionLimits,
  type SimActionRate,
  type SimCalibration,
} from "./report.ts";
import { pairProblems, pairRuns, pairsText, pairSummary } from "./pairs.ts";
import { freshSeeds, freshSummary, readFresh } from "./fresh.ts";
import { gapCountsText, gapCountSummary, gapRaiseProblems, gapSizeProblems, loweredCounts, readGapBase, type GapCount } from "./gap-counts.ts";
import { concentrationCatalog, concentrationIntervals, concentrationsSource, concentrationSummary, repeatConcentrations, repeatUnits, STANDARD_CONCENTRATIONS_FILE } from "./repeats.ts";

const { values } = parseArgs({ options: { out: { type: "string" }, write: { type: "boolean", default: false }, limits: { type: "string" }, base: { type: "string" }, fresh: { type: "string" } } });
// A bad commit id stops the command before the long runs.
const seeds = values.fresh === undefined ? undefined : freshSeeds(values.fresh);
const LIMITS_FILE = new URL("action-limits.json", BARS_FOLDER);
// The evidence of a run does not depend on the concentrations. Thus the fit of the concentrations comes first, and the
// fit of the policy and the gate use the catalog with them.
const fitRuns = await simRuns(SIM_FIT_SEEDS);
const concentrations = repeatConcentrations(fitRuns.outcomes);
const catalog = concentrationCatalog(concentrations);
const fit = fitPolicy(withCatalog(fitRuns.outcomes, catalog));
const runs = await simRuns(SIM_SEEDS, fit.policy, catalog);
const pairs = await pairRuns(undefined, catalog);
const rotations = await rotationOutcomes(SIM_SEEDS, fit.policy, catalog);
const limitRuns: string[] = [];
if (values.limits !== undefined) {
  const rates: Readonly<Record<string, SimActionRate>>[] = [];
  const calibrations: SimCalibration[] = [];
  for (const seeds of SIM_LIMIT_SETS) {
    const each = seeds === SIM_SEEDS ? runs : await simRuns(seeds, fit.policy, catalog);
    limitRuns.push(...each.problems.map((problem) => `The limit seeds ${seeds.join(", ")}: ${problem}`));
    rates.push(actionRates(each.outcomes));
    calibrations.push(gateCalibration(each.outcomes));
  }
  await writeFile(LIMITS_FILE, actionLimitsText(actionLimits(values.limits, SIM_LIMIT_SETS, rates, calibrations)));
}
let limits = await readFile(LIMITS_FILE, "utf8").then(
  (text) => JSON.parse(text) as ActionLimits,
  () => undefined,
);
const newClasses = new Set(limits === undefined || !values.write ? [] : classesWithNoLimit(actionRates(runs.outcomes), limits));
if (limits !== undefined && newClasses.size > 0) {
  const rates: Readonly<Record<string, SimActionRate>>[] = [];
  for (const seeds of limits.sets) {
    const each = await simRuns(seeds, fit.policy, catalog, newClasses);
    limitRuns.push(...each.problems.map((problem) => `The limit seeds ${seeds.join(", ")}: ${problem}`));
    rates.push(actionRates(each.outcomes));
  }
  limits = withNewLimits(limits, rates);
  await writeFile(LIMITS_FILE, actionLimitsText(limits));
}
// The command reads the counts of the gaps before it writes a file. Thus --write cannot widen a gap.
const COUNTS_FILE = new URL("gap-counts.json", BARS_FOLDER);
const counts = await readFile(COUNTS_FILE, "utf8").then(
  (text) => JSON.parse(text) as GapCount[],
  () => undefined,
);
const base = values.base === undefined ? undefined : await readGapBase(values.base, fileURLToPath(new URL("../../../", BARS_FOLDER)), runCommand);
const freshRuns = seeds === undefined ? undefined : { ...(await simRuns(seeds, fit.policy, catalog)), rotations: await rotationOutcomes(seeds, fit.policy, catalog) };
const fresh = freshRuns === undefined ? undefined : readFresh({ outcomes: runs.outcomes, rotations }, freshRuns, limits);
const freshText = values.fresh === undefined || seeds === undefined || freshRuns === undefined || fresh === undefined ? "" : `\n${freshSummary(values.fresh, seeds, fresh)}`;
const summary = `${simSummary(runs, limits)}\n${pairSummary(pairs)}\n${historySummary(runs.outcomes, rotations)}\n${gapCountSummary(runs.outcomes, counts, base)}\n${policySummary(fit)}\n${falseActionSummary(runs.outcomes, fit.policy)}\n${concentrationSummary(concentrations, runs.outcomes, catalog, concentrationIntervals(repeatUnits(fitRuns.outcomes), concentrations))}${freshText}${limits === undefined || newClasses.size === 0 ? "" : `\n${firstLimitsSummary(limits, newClasses)}`}`;
if (values.out !== undefined) {
  await mkdir(values.out, { recursive: true });
  await writeFile(join(values.out, "summary.md"), summary);
  const outcomes = runs.outcomes.map((each) => ({ seed: each.seed, case: each.case.id, term: each.case.term, medium: each.case.medium, ipv6: each.case.ipv6, predicted: each.predicted ?? null, reason: each.reason ?? null, visits: each.visits, action: each.action ?? null }));
  await writeFile(join(values.out, "outcomes.json"), `${JSON.stringify(outcomes, null, 2)}\n`);
}
process.stdout.write(summary);
const problems = [...fitRuns.problems.map((problem) => `The fit: ${problem}`), ...fit.problems, ...runs.problems, ...limitRuns, ...pairProblems(pairs)];
if (limits === undefined) problems.push("The file bars/action-limits.json has no limits. Start the command with --limits <reason>.");
else problems.push(...limitProblems(actionRates(runs.outcomes), gateCalibration(runs.outcomes), limits));
problems.push(...binProblems(gateCalibration(runs.outcomes)));
problems.push(...falseActionProblems(runs.outcomes));
problems.push(...rotationProblems(runs.outcomes, rotations));
problems.push(...harmProblems(actionRates(runs.outcomes)));
if (freshRuns !== undefined && fresh !== undefined) problems.push(...[...freshRuns.problems, ...fresh.problems].map((problem) => `The fresh seeds: ${problem}`));
problems.push(...gapSizeProblems(runs.outcomes, base?.counts ?? counts));
if (base?.counts !== undefined) problems.push(...gapRaiseProblems(base.counts, counts ?? [], base.changed));
if (problems.length > 0 || runs.bars.tag === "err") {
  process.stderr.write(`${problems.join("\n")}\n`);
  process.exit(2);
}
let stale = false;
for (const [file, text] of [
  [new URL("sim.json", BARS_FOLDER), barsText(runs.bars.value)],
  [new URL("sim-gaps.json", BARS_FOLDER), gapsText(runs)],
  [new URL("pairs.json", BARS_FOLDER), pairsText(pairs)],
  [new URL("actions.json", BARS_FOLDER), actionsText(runs.outcomes)],
  [new URL("histories.json", BARS_FOLDER), historiesText(runs.outcomes, rotations)],
  [new URL("calibration.json", BARS_FOLDER), calibrationText(runs.outcomes)],
  [new URL("policy.json", BARS_FOLDER), policyText(fit)],
  [STANDARD_POLICY_FILE, policySource(fit.policy)],
  [STANDARD_CONCENTRATIONS_FILE, concentrationsSource(concentrations)],
] as const) {
  if (values.write) await writeFile(file, text);
  else if ((await readFile(file, "utf8").catch(() => "")) !== text) {
    process.stderr.write(`The file ${file.pathname} does not have the values of the runs. Start the command with --write, and tell the reason in the PR.\n`);
    stale = true;
  }
}
// A run can only lower a count. A raise is a change by hand, in a pull request of its own.
if (values.write && counts !== undefined) await writeFile(COUNTS_FILE, gapCountsText(loweredCounts(runs.outcomes, counts)));
if (stale) process.exit(1);
