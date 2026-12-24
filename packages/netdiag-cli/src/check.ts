import { getServers } from "node:dns";
import { realClock, type Clock } from "@mark1russell7/algebra/clock";
import { DIAGNOSIS_ATTRIBUTES, DIAGNOSIS_EVENT, estimateAttributes, estimatesOf, LINK_SUBJECT, nodeResolveTxt, visitTarget, type Cause, type RdapGet, type TlsProbeOptions, type TxtResolve, type VisitHost, type VisitRole, type VisitStep } from "@mark1russell7/netdiag";
import { commandHost, type ToolHost } from "@mark1russell7/netdiag/tools";
import { diagnostics, type Diagnostics } from "@mark1russell7/otel-ts/log";
import { errorMessage } from "@mark1russell7/text";
import { context, logs, SeverityNumber, trace, type Attributes } from "@opentelemetry/api";
import { runCommand } from "@procedures/shell/command";
import { dataFolder, openHistory, withHistory, type HistoryStore } from "./history-store.ts";
import { planCheck, type CheckOptions, type CheckPlan } from "./plan.ts";
import { CERT_LOGS_SOURCE, systemRdap } from "./rdap.ts";
import { reportOf, type CheckReport } from "./report.ts";
import { packageVersion } from "./version.ts";

// The edge of a check: the visit sends the packets, starts the outside tools, and sends the lookups of the owners and
// the origins. A test gives a fake tool host, fake ports of RDAP and TXT, and servers on the loopback addresses.

/** The name of the scope of the log records of the command line. */
const CLI_SCOPE = "@mark1russell7/netdiag-cli";

/** The parts of the computer that a check uses. A test gives its own parts. */
export interface CheckDeps {
  readonly clock: Clock;
  /** The host of the outside tools. Without it, the check starts no `ping`. */
  readonly tools?: ToolHost | undefined;
  /** The DNS resolvers of the computer, in the form of `getServers()` of `node:dns`. */
  readonly resolvers: readonly string[];
  /** The trust stores of the TLS handshake. The default is the roots of Node.js. */
  readonly tls?: TlsProbeOptions | undefined;
  /** The port of the lookups of the owners of the hops. Without it, the option `owners` looks up no owner. */
  readonly rdap?: RdapGet | undefined;
  /** The port of the TXT queries of the origin AS of the hops. Without it, the option `owners` looks up no origin AS. */
  readonly origins?: TxtResolve | undefined;
  /** The port of the lookups in the certificate logs. Without it, the option `certLogs` looks up no name. */
  readonly logs?: RdapGet | undefined;
  /** This function opens the history of the good checks. Without it, the check compares with no history and keeps nothing. */
  readonly history?: (() => Promise<HistoryStore>) | undefined;
  readonly signal?: AbortSignal | undefined;
}

/**
 * This function gives the parts of this computer: the monotonic clock, `runCommand` of `@procedures/shell` and the DNS
 * resolvers. It also gives the port of RDAP over `polite-crawler` and the port of TXT queries over `node:dns`. The history
 * of the good checks is in the data folder of the user.
 */
export function systemDeps(): CheckDeps {
  return {
    clock: realClock,
    tools: commandHost(runCommand, process.platform),
    resolvers: getServers(),
    rdap: systemRdap(packageVersion()),
    origins: nodeResolveTxt,
    logs: systemRdap(packageVersion(), CERT_LOGS_SOURCE),
    history: () => openHistory({ folder: dataFolder(), system: { platform: process.platform, run: runCommand, systemRoot: process.env["SystemRoot"] } }),
  };
}

/**
 * This function tells if a check is good: its most probable cause is `none`. The history explains the values of a good
 * check in each later check, thus a check of an interception must not be good. The gate of the simulated world holds that.
 */
export function isGoodCheck(report: { readonly causes: readonly { readonly kind: Cause["kind"] }[] }): boolean {
  return report.causes[0]?.kind === "none";
}

/** The hosts of a plan with a history: the target and each reference host, with the port of its HTTP request. */
function historyHosts(plan: CheckPlan): readonly { readonly role: VisitRole; readonly host: VisitHost; readonly port: number }[] {
  const portOf = (host: VisitHost): number => host.port ?? (plan.scheme === "http" ? 80 : 443);
  return [
    { role: "target" as const, host: plan.visit.target, port: portOf(plan.visit.target) },
    ...(plan.visit.references ?? []).map((host) => ({ role: "reference" as const, host, port: portOf(host) })),
  ];
}

/**
 * This function plans a check, starts its visit, and gives the report.
 *
 * It throws a `RangeError` with each problem of the options before the first probe. With a history, each host compares
 * with its last good check, and a good check keeps its values. A history that fails gives a problem of this computer in
 * the report, and the check goes on without it.
 */
export async function check(options: CheckOptions, deps: CheckDeps): Promise<CheckReport> {
  const planned = planCheck(options, { resolvers: deps.resolvers });
  if (planned.tag === "err") throw new RangeError(planned.error.join("\n"));
  const plan = planned.value;
  const log = diagnostics(CLI_SCOPE);
  const steps: VisitStep[] = [];
  const failed = (work: string, error: unknown): void => {
    steps.push({ kind: "problem", role: "local", host: LINK_SUBJECT, problem: `The ${work} of the history of the good checks failed. ${errorMessage(error)}` });
    log.error(`The ${work} of the history of the good checks failed.`, error, { "netdiag.history.work": work });
  };
  const hosts = historyHosts(plan);
  const history = plan.history !== false && deps.history !== undefined ? await openedHistory(deps.history, hosts, failed) : undefined;
  const known = history?.hosts ?? hosts.map((each) => each.host);
  const visit = visitTarget(
    { ...plan.visit, target: known[0] ?? plan.visit.target, references: known.slice(1) },
    {
      clock: deps.clock,
      tools: deps.tools,
      pingCount: plan.pingCount,
      mtrCycles: plan.mtrCycles,
      owners: plan.owners ? deps.rdap : undefined,
      origins: plan.owners ? deps.origins : undefined,
      logs: plan.certLogs === true ? deps.logs : undefined,
      mtu: plan.mtu,
      scheme: plan.scheme,
      path: plan.path,
      tls: deps.tls,
      signal: deps.signal,
    },
  );
  for await (const step of visit) steps.push(step);
  const report = reportOf(plan, steps, history?.store.hasher);
  logEstimates(log, steps);
  markSpan(report);
  sendDiagnosis(report);
  if (history === undefined) return report;
  let kept = 0;
  if (isGoodCheck(report)) {
    try {
      for (const { role, host, port } of hosts) {
        const mine = steps.filter((step) => step.role === role && step.host === host.host);
        if (await history.store.keep(host.host, port, mine)) kept += 1;
      }
    } catch (error) {
      failed("write", error);
      return reportOf(plan, steps, history.store.hasher);
    }
  }
  logHistory(log, known, kept);
  return report;
}

/**
 * This function writes one log record for each estimate of the visit: the value, its samples and its interval. The gauges of
 * the visit keep the last value of each series, and the records keep each value. No record names a host.
 */
function logEstimates(log: Diagnostics, steps: readonly VisitStep[]): void {
  if (!log.enabled("info")) return;
  for (const step of steps) {
    if (step.kind !== "fact") continue;
    for (const estimate of estimatesOf(step.fact)) {
      log.info(`An estimate of ${estimate.name}.`, {
        ...estimateAttributes(estimate, step.role),
        "netdiag.estimate.name": estimate.name,
        "netdiag.estimate.value": estimate.value,
        "netdiag.estimate.samples": estimate.samples,
        ...(estimate.low === undefined ? {} : { "netdiag.estimate.low": estimate.low }),
        ...(estimate.high === undefined ? {} : { "netdiag.estimate.high": estimate.high }),
      });
    }
  }
}

/** This function gives the active span the most probable cause of the report: its id, its kind and its probability. The id comes from the catalog, thus it names no host. */
function markSpan(report: CheckReport): void {
  const cause = report.causes[0];
  if (cause === undefined) return;
  trace.getActiveSpan()?.setAttributes({
    [DIAGNOSIS_ATTRIBUTES.cause]: cause.id,
    [DIAGNOSIS_ATTRIBUTES.kind]: cause.kind,
    [DIAGNOSIS_ATTRIBUTES.probability]: cause.probability,
  });
}

/**
 * This function gives the attributes of the event of a diagnosis: the most probable cause and the next step. A report
 * with no cause gives `undefined`. The attributes have ids, a layer and numbers only, because a summary or an
 * instruction can name a private host.
 */
export function diagnosisAttributes(report: Pick<CheckReport, "causes" | "next">): Attributes | undefined {
  const [cause] = report.causes;
  if (cause === undefined) return undefined;
  return {
    [DIAGNOSIS_ATTRIBUTES.cause]: cause.id,
    [DIAGNOSIS_ATTRIBUTES.kind]: cause.kind,
    ...(cause.layer === undefined ? {} : { [DIAGNOSIS_ATTRIBUTES.layer]: cause.layer }),
    [DIAGNOSIS_ATTRIBUTES.probability]: cause.probability,
    ...(report.next === null ? {} : { [DIAGNOSIS_ATTRIBUTES.next]: report.next.id, [DIAGNOSIS_ATTRIBUTES.gain]: report.next.gain }),
  };
}

/** This function sends the event of the diagnosis of a check in the active span. With no SDK in the program, it sends nothing. */
function sendDiagnosis(report: CheckReport): void {
  const attributes = diagnosisAttributes(report);
  if (attributes === undefined) return;
  logs.getLogger(CLI_SCOPE).emit({
    eventName: DIAGNOSIS_EVENT,
    severityNumber: SeverityNumber.INFO,
    severityText: "INFO",
    body: "The diagnosis of a check.",
    attributes,
    context: context.active(),
  });
}

/** This function writes one log record of the use of the history: counts only, with no host and no value. */
function logHistory(log: Diagnostics, hosts: readonly VisitHost[], kept: number): void {
  log.info("The check used the history of the good checks.", {
    "netdiag.history.hosts": hosts.length,
    "netdiag.history.read": hosts.filter((host) => host.history !== undefined).length,
    "netdiag.history.kept": kept,
  });
}

/** This function opens the history and reads the last good check of each host. A failure gives `undefined` and one call of `failed`. */
async function openedHistory(
  open: () => Promise<HistoryStore>,
  hosts: ReturnType<typeof historyHosts>,
  failed: (work: string, error: unknown) => void,
): Promise<{ readonly store: HistoryStore; readonly hosts: readonly VisitHost[] } | undefined> {
  try {
    const store = await open();
    const known: VisitHost[] = [];
    for (const { host, port } of hosts) known.push(await withHistory(host, port, store));
    return { store, hosts: known };
  } catch (error) {
    failed("read", error);
    return undefined;
  }
}
