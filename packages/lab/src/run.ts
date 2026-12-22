import { realClock, type Clock } from "@mark1russell7/algebra/clock";
import { errorMessage } from "@mark1russell7/text";
import {
  DNS_ANSWER,
  DNS_PROBE,
  LINK_PROBE,
  STANDARD_CATALOG,
  createRunner,
  describeOutcome,
  diagnose,
  factsOf,
  httpProbe,
  labRecordOf,
  readEvidence,
  scopeOf,
  type Catalog,
  type Evidence,
  type Fact,
  type Grant,
  type LabRecord,
  type ProbeOutcome,
  type Reach,
  type ReadOptions,
  type VisitStep,
} from "@mark1russell7/netdiag";
import { REFERENCE_NAME, TARGET_NAME, signsOf, type CaseSign, type LabCase, type LabHosts, type Sign } from "./cases.ts";
import { startWorld, type LabTrust, type World } from "./world.ts";

/** The time limit of a DNS query of the lab, in milliseconds. */
export const DNS_TIMEOUT_MS = 2000;
/** The time limit of an HTTP request of the lab, in milliseconds. */
export const HTTP_TIMEOUT_MS = 5000;

/**
 * The most visits of one case in a round. A random fault does not show each sign in each visit. For example, a loss of
 * 20 % keeps 19 or 20 of 20 pings in 7 of 100 visits. Then the case loop visits the case again.
 */
export const LAB_VISITS = 3;

/**
 * The result of one run of a case.
 *
 * - `read`: the world showed each sign of the fault, and the record has the diagnosis.
 * - `no-read`: the world did not start, a probe did not end, or a sign is missing. The reason tells which.
 *
 * `evidence` has the evidence of the run as `feature=value`, with `@target` or `@reference`. `visits` is the count of the
 * visits of the case in the round. The run has the last visit.
 */
export type CaseRun =
  | { readonly status: "read"; readonly case: string; readonly round: number; readonly visits: number; readonly record: LabRecord; readonly evidence: readonly string[] }
  | { readonly status: "no-read"; readonly case: string; readonly round: number; readonly visits: number; readonly reason: string; readonly evidence: readonly string[] };

/** The variant of the true class of a case: the reach and the degree of its fault. */
export interface CaseFault {
  readonly reach?: Reach | undefined;
  readonly degree?: string | undefined;
}

/** The part of a case that the case loop uses: its id, its true class and the signs that its world must show. */
export interface CaseBase {
  readonly id: string;
  readonly truth: string;
  readonly signs: readonly CaseSign[];
  /** The variant of the fault. A case needs it only when the action of its class changes with the variant. */
  readonly variant?: CaseFault | undefined;
}

/**
 * The result of the visit of one case.
 *
 * - `visited`: the facts of the probes, the options that read them, and a problem for each probe that did not end.
 *   A visit of `visitTarget` also keeps its `steps`, with the role and the host of each step.
 * - `no-visit`: the world of the case did not start. The reason tells why.
 */
export type Visit =
  | {
      readonly status: "visited";
      readonly facts: readonly Fact[];
      readonly read: ReadOptions;
      readonly problems: readonly string[];
      readonly steps?: readonly VisitStep[] | undefined;
    }
  | { readonly status: "no-visit"; readonly reason: string };

/** The visits of one round of a lab. A lab can keep one world for each round, and change only the fault of each case. */
export interface LabRound<C> {
  /** This method makes the world of a case, starts the probes and gives the visit. */
  visit(labCase: C): Promise<Visit>;
  /** This method stops the world of the round. */
  close(): Promise<void>;
}

/** The options of a lab run. */
export interface RunOptions {
  readonly hosts: LabHosts;
  readonly trust: LabTrust;
  /** The default is the standard catalog. */
  readonly catalog?: Catalog | undefined;
  /** The default is the real clock. */
  readonly clock?: Clock | undefined;
}

function labelOf(evidence: Evidence): string {
  return `${evidence.feature}=${evidence.value}@${evidence.primary ? "target" : "reference"}`;
}

/** This function reads one label of the evidence of a run, `feature=value@target` or `feature=value@reference`. */
export function evidenceOfLabel(label: string): Evidence {
  const equals = label.indexOf("=");
  const at = label.lastIndexOf("@");
  const role = label.slice(at + 1);
  if (equals < 1 || at < equals || (role !== "target" && role !== "reference")) throw new RangeError(`The label ${label} is not feature=value@target or feature=value@reference.`);
  return { feature: label.slice(0, equals), value: label.slice(equals + 1, at), primary: role === "target" };
}

function signLabel(sign: CaseSign): string {
  return signsOf(sign)
    .map((one) => `${one.feature}=${one.value}@${one.primary ? "target" : "reference"}`)
    .join(" or ");
}

/** This function tells if the evidence shows one sign. */
function shows(evidence: readonly Evidence[], sign: Sign): boolean {
  return evidence.some((item) => item.feature === sign.feature && item.primary === sign.primary && item.value === sign.value);
}

/** This function gives the signs of a case that the evidence does not show. A group with no shown sign is not shown. */
export function missingSigns(signs: readonly CaseSign[], evidence: readonly Evidence[]): CaseSign[] {
  return signs.filter((sign) => !signsOf(sign).some((one) => shows(evidence, one)));
}

/**
 * This function changes the visit of a case into a run. A run has a read only when each probe ended and the evidence
 * shows each sign of the case. The read has the diagnosis of the catalog. `visits` is the count of the visits of the case.
 */
export function readVisit(labCase: CaseBase, round: number, visit: Visit, catalog: Catalog, visits = 1): CaseRun {
  const noRead = (reason: string, evidence: readonly string[] = []): CaseRun => ({ status: "no-read", case: labCase.id, round, visits, reason, evidence });
  if (visit.status === "no-visit") return noRead(visit.reason);
  const reading = readEvidence(visit.facts, visit.read);
  const evidence = reading.evidence.map(labelOf);
  const problems = [...visit.problems];
  const missing = missingSigns(labCase.signs, reading.evidence);
  if (missing.length > 0) problems.push(`The world did not show the signs ${missing.map(signLabel).join(", ")}.`);
  if (problems.length > 0) return noRead(problems.join(" "), evidence);
  const record = labRecordOf(catalog, `${labCase.id}#${round}`, labCase.truth, diagnose(catalog, reading.evidence));
  if (record.tag === "err") return noRead(record.error, evidence);
  return { status: "read", case: labCase.id, round, visits, record: record.value, evidence };
}

/**
 * This function tells if the case loop visits a case again: each probe ended, but the evidence does not show each sign
 * of the case. A visit with a problem does not get a new visit, because a problem is a fault of the lab.
 */
export function visitAgain(labCase: CaseBase, visit: Visit): boolean {
  if (visit.status !== "visited" || visit.problems.length > 0) return false;
  return missingSigns(labCase.signs, readEvidence(visit.facts, visit.read).evidence).length > 0;
}

/** This function gives the cases in the order of a round: round `r` starts at case `r`, so no case is always first. */
export function roundOrder<T>(cases: readonly T[], round: number): T[] {
  if (cases.length === 0) return [];
  const start = round % cases.length;
  return [...cases.slice(start), ...cases.slice(0, start)];
}

/**
 * This function is the loop of the rounds of each lab. It starts each round, visits each case in the order of the
 * round, and stops the round. `read` changes each visit into a run. The function gives the runs in the order of their start.
 *
 * - A round that does not start gives a visit `no-visit` for each of its cases. A visit that throws gives a visit `no-visit`.
 * - When `again` is true for a visit, the function visits the case again, `LAB_VISITS` times or fewer. `read` gets the last visit.
 * - `first` is the number of the first round. A gate with looks continues the numbers of its earlier rounds.
 */
export async function visitRounds<C, R>(
  cases: readonly C[],
  rounds: number,
  startRound: (round: number) => Promise<LabRound<C>>,
  read: (labCase: C, round: number, visit: Visit, visits: number) => R,
  onRun?: (run: R) => void,
  again: (labCase: C, visit: Visit) => boolean = () => false,
  first = 0,
): Promise<R[]> {
  if (!Number.isInteger(rounds) || rounds < 1) throw new RangeError(`The number of rounds ${rounds} is not a positive integer.`);
  const runs: R[] = [];
  const keep = (run: R): void => {
    runs.push(run);
    onRun?.(run);
  };
  for (let round = first; round < first + rounds; round++) {
    const order = roundOrder(cases, round);
    let labRound: LabRound<C>;
    try {
      labRound = await startRound(round);
    } catch (thrown) {
      for (const labCase of order) keep(read(labCase, round, { status: "no-visit", reason: `The round did not start: ${errorMessage(thrown)}` }, 0));
      continue;
    }
    try {
      for (const labCase of order) {
        for (let visits = 1; ; visits++) {
          let visit: Visit;
          try {
            visit = await labRound.visit(labCase);
          } catch (thrown) {
            visit = { status: "no-visit", reason: `The visit did not end: ${errorMessage(thrown)}` };
          }
          if (visits < LAB_VISITS && again(labCase, visit)) continue;
          keep(read(labCase, round, visit, visits));
          break;
        }
      }
    } finally {
      await labRound.close();
    }
  }
  return runs;
}

/**
 * This function is the case loop of the labs that diagnose each case. It is `visitRounds` with `readVisit` of the
 * catalog, so each run has the diagnosis of its case, or no read. A visit that does not show each sign of its case
 * gets a new visit (`visitAgain`). Thus a read is a diagnosis of a world that showed its fault, as in the simulated world.
 */
export function runRounds<C extends CaseBase>(
  cases: readonly C[],
  rounds: number,
  startRound: (round: number) => Promise<LabRound<C>>,
  catalog: Catalog,
  onRun?: (run: CaseRun) => void,
): Promise<CaseRun[]> {
  return visitRounds(cases, rounds, startRound, (labCase, round, visit, visits) => readVisit(labCase, round, visit, catalog, visits), onRun, visitAgain);
}

/**
 * This function starts the probes of one name. The DNS probe asks the lab resolver. The HTTP probe then connects to
 * the first address of the answer. The function gives the facts, and a problem for each probe that did not end.
 *
 * The loopback lab keeps this visit, not `visitTarget` of netdiag. That visit also asks AAAA and connects to each
 * address, and thus changes the facts of the loopback cases.
 */
async function visitName(world: World, options: RunOptions, runner: ReturnType<typeof createRunner>, name: string, port: number): Promise<{ facts: Fact[]; problems: string[] }> {
  const facts: Fact[] = [];
  const problems: string[] = [];
  const keep = (outcome: ProbeOutcome<unknown>, what: string): readonly Fact[] => {
    if (outcome.status !== "done") {
      problems.push(`The ${what} of ${name} did not end: ${describeOutcome(outcome)}.`);
      return [];
    }
    facts.push(...outcome.facts);
    return outcome.facts;
  };
  const dns = keep(await runner.run(DNS_PROBE, { name, resolver: world.resolver.host, port: world.resolver.port, timeoutMs: DNS_TIMEOUT_MS }), "DNS probe");
  const address = factsOf(DNS_ANSWER, dns).find((fact) => fact.value.outcome === "ok")?.value.addresses[0];
  if (address === undefined) return { facts, problems };
  const probe = httpProbe({ publicRoots: [options.trust.lab.cert], roots: [options.trust.proxy.cert] });
  keep(await runner.run(probe, { address, scheme: "https", port, host: name, timeoutMs: HTTP_TIMEOUT_MS }), "HTTP probe");
  return { facts, problems };
}

/**
 * This function starts the world of a loopback case, examines the target and the reference host, and stops the world.
 * The scope of the runner has the ranges of the lab hosts only.
 *
 * The visit reads the link of the computer first, as each visit of netdiag does. Without the link, a resolver with no
 * DNS service and a down interface give the same evidence.
 */
export async function visitLoopback(labCase: LabCase, options: RunOptions): Promise<Visit> {
  const grants: Grant[] = options.hosts.ranges.map((cidr) => ({ kind: "range", cidr, basis: "owned", note: "a host of the lab" }));
  const scope = scopeOf(grants);
  if (scope.tag === "err") return { status: "no-visit", reason: `The scope of the lab has problems: ${scope.error.join(" ")}` };
  let world: World;
  try {
    world = await startWorld(options.hosts, labCase, options.trust);
  } catch (thrown) {
    return { status: "no-visit", reason: `The world did not start: ${errorMessage(thrown)}` };
  }
  try {
    const runner = createRunner({ scope: scope.value, clock: options.clock ?? realClock });
    const link = await runner.run(LINK_PROBE, {});
    const linkProblems = link.status === "done" ? [] : [`The read of the link did not end: ${describeOutcome(link)}.`];
    const target = await visitName(world, options, runner, TARGET_NAME, world.targetPort);
    const reference = await visitName(world, options, runner, REFERENCE_NAME, world.referencePort);
    const primary = new Set(target.facts.map((fact) => fact.id));
    return { status: "visited", facts: runner.facts(), read: { primary: (fact) => primary.has(fact.id) }, problems: [...linkProblems, ...target.problems, ...reference.problems] };
  } finally {
    await world.close();
  }
}

/** This function starts the world of a loopback case, examines it and stops it. */
export async function runCase(labCase: LabCase, round: number, options: RunOptions): Promise<CaseRun> {
  return readVisit(labCase, round, await visitLoopback(labCase, options), options.catalog ?? STANDARD_CATALOG);
}

/** This function starts each loopback case once in each round. Each case has its own world. */
export async function runLab(cases: readonly LabCase[], rounds: number, options: RunOptions, onRun?: (run: CaseRun) => void): Promise<CaseRun[]> {
  const loopbackRound: LabRound<LabCase> = { visit: (labCase) => visitLoopback(labCase, options), close: () => Promise.resolve() };
  return runRounds(cases, rounds, () => Promise.resolve(loopbackRound), options.catalog ?? STANDARD_CATALOG, onRun);
}
