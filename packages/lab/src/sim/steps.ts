import {
  actionCost,
  chooseStep,
  diagnose,
  featuresOf,
  harmfulOf,
  HTTP_RESPONSE,
  ICMP_ECHO,
  LOSS_DEGREES,
  ruleOf,
  STANDARD_ACTIONS,
  STANDARD_CATALOG,
  STANDARD_POLICY,
  TCP_CONNECT,
  TLS_HANDSHAKE,
  type ActionKind,
  type ActionPolicy,
  type Candidate,
  type Catalog,
  type Evidence,
} from "@mark1russell7/netdiag";
import { mean, wilson } from "@mark1russell7/rigor-statistics";
import { fault, NO_FAULT, termClasses, type FaultTerm } from "../grammar.ts";
import { evidenceOfLabel, readVisit } from "../run.ts";
import { BARS_FOLDER } from "../worlds.ts";
import { SIM_CLASSES, simCases, type SimCase } from "./cases.ts";
import type { Medium } from "./network.ts";
import { caseVariant } from "./report.ts";
import { simVisit } from "./world.ts";

// The gate of the choice between a probe and an action (`chooseStep` of netdiag). The other gates of the simulated world
// give the action after one visit. A service can also pay for one more probe before it acts. This sweep visits the cases
// where the first visit leaves the action open: a loss at the border of two degrees with different actions, and a
// private root with no history. One more group is a plan of each class, as a service meets them. The sweep counts the probes, their time, the harm and the cost of the action after them.

/** A group of cases of the sweep: a border where the correct action changes, or the plan with cases of each class. */
export type StepGroup = "plan" | "path.loss" | "wifi.weak" | "private-root";

/** The groups of the sweep, in the order of the file. */
export const STEP_GROUPS: readonly StepGroup[] = ["plan", "path.loss", "wifi.weak", "private-root"];

/** The seed of the plan, and its number of cases of each class. No fit and no limit reads this seed. */
const PLAN_SEED = 900_001;
const PLAN_CASES = 20;

/** The number of cases of each group. The borders of a loss need more cases, because their actions differ from case to case. */
export const STEP_CASES: Readonly<Record<StepGroup, number>> = { plan: PLAN_CASES * SIM_CLASSES.length, "path.loss": 400, "wifi.weak": 400, "private-root": 200 };

/** The most probes of one case. A choice that wants more gives its action. */
export const STEP_PROBES = 4;

/** The distance of the loss of an exchange from a border, on each side. */
const BORDER_WIDTH = 0.05;

/** The file of the rows of the sweep. */
export const STEPS_FILE: URL = new URL("steps.json", BARS_FOLDER);

/**
 * The prices of the sweep: the cost of one second of probes, in the unit of `ActionCosts`. A price of 0.01 makes 100
 * seconds of probes as bad as one useless action. `null` is the choice with no probe.
 */
export const STEP_PRICES: readonly (number | null)[] = [null, 0.05, 0.02, 0.01, 0.005];

/**
 * The price of the gate. A price is a preference of the service, and no lab can measure it. This price had the least cost
 * on a first set of cases. The file uses other seeds, so the choice of the price does not make its rows better.
 */
export const STEP_PRICE = 0.01;

/**
 * The groups where the probes do not pay for their price: the border of a loss on a weak Wi-Fi link. The share of such a
 * case is between two degrees of the catalog. More echo requests confirm that share, and they do not move the case to one
 * degree. The model takes each degree as exact, so it expects more from a probe than the probe gives. The test fails when
 * a group of this list has a gain, or when another group has none.
 */
export const STEP_OPEN: readonly StepGroup[] = ["wifi.weak"];

/**
 * This function gives the borders of the loss where the action changes. A border is the middle of two degrees that are
 * next to each other and have different actions.
 */
export function lossBorders(cause: "path.loss" | "wifi.weak"): readonly number[] {
  const kindOf = (degree: string): ActionKind => ruleOf(STANDARD_ACTIONS, cause, "shared", degree).action.kind;
  return LOSS_DEGREES.flatMap((degree, index) => {
    const next = LOSS_DEGREES[index + 1];
    return next === undefined || kindOf(degree.id) === kindOf(next.id) ? [] : [(degree.loss + next.loss) / 2];
  });
}

const LOSS_PLACES = ["lan", "gateway", "provider", "transit", "remote"] as const;

/**
 * This function gives the term of a case of a group. A loss takes turns on the two sides of each border. A private root
 * is of a healthy site or of an interception, in turns. Their first visits have the same facts.
 */
function termOf(group: Exclude<StepGroup, "plan">, index: number): FaultTerm {
  if (group === "private-root") return index % 2 === 0 ? fault("tls/wrong", { place: "server", kind: "private" }) : fault("tls/intercept", { place: "remote" });
  const borders = lossBorders(group);
  const border = borders[index % borders.length] ?? 0;
  const turn = Math.floor(index / borders.length);
  const q = border + BORDER_WIDTH * (((turn % 8) + 0.5) / 4 - 1);
  // A loss of an exchange with the chance q is a loss of 1 - sqrt(1 - q) in each direction.
  const share = 1 - Math.sqrt(1 - q);
  if (group === "wifi.weak") return fault("wifi/loss", { place: "link", kind: "all", signal: "weak", share });
  const place = LOSS_PLACES[Math.floor(turn / 8) % LOSS_PLACES.length] ?? "transit";
  return fault("path/loss", { place, direction: "both", share });
}

/** This function gives the cases of a group. The medium and IPv6 take turns, and only the plan has histories. No first visit has a lookup. */
export function stepCases(group: StepGroup, n: number = STEP_CASES[group]): readonly SimCase[] {
  if (group === "plan") return simCases(PLAN_SEED, PLAN_CASES).slice(0, n).map((each) => ({ ...each, logs: false }));
  return Array.from({ length: n }, (_, index) => {
    const term = termOf(group, index);
    const medium: Medium = group === "wifi.weak" || Math.floor(index / 2) % 2 === 1 ? "wifi" : "wired";
    const id = `steps/gate/${group}#${index + 1}`;
    return { id, truth: termClasses(term)[0] ?? NO_FAULT, signs: [], term, medium, ipv6: Math.floor(index / 4) % 2 === 1, history: "unknown", logs: false, seed: `sim:${id}` };
  });
}

const PING = featuresOf([ICMP_ECHO.kind]);
const HTTPS = featuresOf([TCP_CONNECT.kind, TLS_HANDSHAKE.kind, HTTP_RESPONSE.kind]);
const probe = (id: string, cost: number, features: readonly string[], primary: boolean): Candidate => ({ id, cost, observes: features.map((feature) => ({ feature, primary })) });

/** The probe of the certificate logs. It is a candidate only after a private root, and only one time. */
const LOGS = probe("target.logs", 5, ["tls.logged"], true);

/** The probes that a service can start again after a visit. The cost is the time of the probe in seconds, as in the command. */
export const STEP_CANDIDATES: readonly Candidate[] = [probe("target.ping", 5, PING, true), probe("reference.ping", 5, PING, false), probe("target.https", 3, HTTPS, true), probe("reference.https", 3, HTTPS, false)];

/** This function gives the candidates for the evidence of a case. */
export function candidatesFor(evidence: readonly Evidence[]): readonly Candidate[] {
  const has = (feature: string, value?: string): boolean => evidence.some((each) => each.primary && each.feature === feature && (value === undefined || each.value === value));
  return has("tls.trust", "private") && !has("tls.logged") ? [...STEP_CANDIDATES, LOGS] : STEP_CANDIDATES;
}

/** The end of one case: its probes in their order, their time, and the action with its true cost. */
export interface StepEnd {
  readonly probes: readonly string[];
  /** The time of the probes, in seconds. */
  readonly seconds: number;
  readonly taken: ActionKind;
  readonly correct: boolean;
  readonly harmful: boolean;
  /** The true cost of the action for the variant of the case. The price of the probes is not in it. */
  readonly cost: number;
}

/** This function gives the evidence of one visit of a case, or `undefined` for a case with no read. */
async function evidenceOf(labCase: SimCase, catalog: Catalog, most?: number): Promise<readonly Evidence[] | undefined> {
  const { visit } = await simVisit(labCase, { most });
  const run = readVisit(labCase, 0, visit, catalog);
  return run.status === "read" ? run.evidence.map(evidenceOfLabel) : undefined;
}

/**
 * This function visits a case and then follows `chooseStep` to an action. Each probe that the choice starts gets its
 * facts from a new visit of the same world with a new seed. Only the features of the probe join the evidence. With the price `null`,
 * the function starts no probe. A case with no read gives `undefined`.
 */
export async function stepsOf(labCase: SimCase, price: number | null, policy: ActionPolicy = STANDARD_POLICY, catalog: Catalog = STANDARD_CATALOG): Promise<StepEnd | undefined> {
  const variant = caseVariant(labCase, catalog);
  const first = await evidenceOf(labCase, catalog);
  if (variant === undefined || first === undefined) return undefined;
  const rule = ruleOf(STANDARD_ACTIONS, labCase.truth, variant.reach, variant.degree);
  const evidence = [...first];
  const probes: string[] = [];
  let seconds = 0;
  for (;;) {
    const candidates = price === null || probes.length >= STEP_PROBES ? [] : candidatesFor(evidence);
    const step = chooseStep(catalog, diagnose(catalog, evidence), STANDARD_ACTIONS, candidates, { price: price ?? 0, policy });
    if (step.kind === "act") {
      const taken = step.choice.action.kind;
      return { probes, seconds, taken, correct: taken === rule.action.kind, harmful: harmfulOf(catalog, rule).includes(taken), cost: actionCost(catalog, rule, taken, policy.costs) };
    }
    const { id, cost, observes } = step.probe.candidate;
    probes.push(id);
    seconds += cost ?? 0;
    // One probe can be silent, as in a real network. Thus the visit of a probe is one visit.
    const facts = (await evidenceOf({ ...labCase, logs: true, seed: `${labCase.seed}/probe-${probes.length}` }, catalog, 1)) ?? [];
    evidence.push(...facts.filter((each) => observes.some((item) => item.feature === each.feature && item.primary === each.primary)));
  }
}

/** The row of one group at one price. */
export interface StepRow {
  readonly group: StepGroup;
  /** The price of one second of probes, or `null` for no probe. */
  readonly price: number | null;
  readonly cases: number;
  readonly correct: number;
  readonly harmful: number;
  /** The high end of the Wilson interval of the harmful actions. */
  readonly harmHigh: number;
  /** The mean true cost of the action of a case, with no price of the probes. */
  readonly cost: number;
  /** The mean number of probes of a case, and their mean time in seconds. */
  readonly probes: number;
  readonly seconds: number;
  /** The number of cases that started each probe one time or more. */
  readonly started: Readonly<Record<string, number>>;
}

const third = (value: number): number => Math.round(value * 1000) / 1000;

/** This function gives the row of one group at one price. */
export async function stepRow(group: StepGroup, price: number | null, n: number = STEP_CASES[group], policy: ActionPolicy = STANDARD_POLICY, catalog: Catalog = STANDARD_CATALOG): Promise<StepRow> {
  const ends: StepEnd[] = [];
  for (const labCase of stepCases(group, n)) {
    const end = await stepsOf(labCase, price, policy, catalog);
    if (end !== undefined) ends.push(end);
  }
  const started: Record<string, number> = {};
  for (const end of ends) for (const id of new Set(end.probes)) started[id] = (started[id] ?? 0) + 1;
  const harmful = ends.filter((each) => each.harmful).length;
  return {
    group,
    price,
    cases: ends.length,
    correct: ends.filter((each) => each.correct).length,
    harmful,
    harmHigh: third(wilson(harmful, ends.length).high),
    cost: third(mean(ends.map((each) => each.cost))),
    probes: third(mean(ends.map((each) => each.probes.length))),
    seconds: third(mean(ends.map((each) => each.seconds))),
    started: Object.fromEntries(Object.entries(started).sort(([a], [b]) => (a < b ? -1 : 1))),
  };
}

/**
 * This function tells if the probes have a gain in a group. The cost of the action plus the price of the probes must be
 * less than the cost with no probe. The harmful actions must not increase.
 */
export function hasGain(rows: readonly StepRow[], group: StepGroup, price: number = STEP_PRICE): boolean {
  const before = rows.find((row) => row.group === group && row.price === null);
  const after = rows.find((row) => row.group === group && row.price === price);
  if (before === undefined || after === undefined) return false;
  return after.cost + price * after.seconds < before.cost && after.harmful <= before.harmful;
}

/** This function gives the text of the file `bars/steps.json`: the price of the gate, then one line for each row. */
export function stepsText(rows: readonly StepRow[]): string {
  return `{\n  "price": ${STEP_PRICE},\n  "rows": [\n${rows.map((row) => `    ${JSON.stringify(row)}`).join(",\n")}\n  ]\n}\n`;
}

/** This function gives the table of the rows, for the summary of the command. */
export function stepsSummary(rows: readonly StepRow[]): string {
  const lines = rows.map((row) => `| ${row.group} | ${row.price ?? "no probe"} | ${row.correct} of ${row.cases} | ${row.harmful} | ${row.harmHigh} | ${row.cost} | ${row.probes} | ${row.seconds} |`);
  return [
    "## The choice between a probe and an action",
    "",
    `The cost is the mean true cost of the action, with no price of the probes. The gate is at the price ${STEP_PRICE}.`,
    "",
    "| Group | Price of a second | Correct actions | Harmful | High end | Cost | Probes | Seconds |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...lines,
    "",
  ].join("\n");
}
