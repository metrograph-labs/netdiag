import type { Clock } from "@mark1russell7/algebra/clock";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { STANDARD_ACTIONS, chooseAction, ruledVariants, type Action, type ActionPolicy, type WaitOn } from "./diagnosis/actions.ts";
import { STANDARD_CATALOG } from "./diagnosis/catalog.ts";
import { UNKNOWN, diagnose, type Evidence } from "./diagnosis/model.ts";
import { STANDARD_POLICY } from "./diagnosis/standard-policy.ts";
import type { Fact } from "./fact.ts";
import type { HistoryHasher } from "./history.ts";
import type { Probe } from "./probe.ts";
import { DEFAULT_MAX_BYTES } from "./probes/native.ts";
import { DNS_TRIES } from "./probes/tries.ts";
import { readEvidence } from "./readers.ts";
import { PROBE_TRACER } from "./run.ts";
import { formatTarget, target } from "./target.ts";
import { DEFAULT_MTR_CYCLES, DEFAULT_PING_COUNT } from "./tools/counts.ts";
import { visitTarget, type VisitOptions } from "./visit.ts";
import type { VisitInput } from "./visit-types.ts";

// netdiag as the add-on of the diagnosis port of `@mark1russell7/service/diagnosis`. The types here have only the fields
// that the adapter reads or gives. Thus a port of `diagnosisPort` is a `DiagnosisPort` of the service by its structure,
// and netdiag needs no dependency on the service.

/** An amount with its unit, as a `Quantity` of `@mark1russell7/quantity`. The adapter gives milliseconds only. */
export interface PortAmount {
  readonly value: number;
  readonly unit: string;
}

/** The part of a failure of a service that the adapter reads. */
export interface PortFailure {
  /** The target of the failed check or call. It is `null` for a source with no address. */
  readonly target: { readonly scheme: string; readonly host: string; readonly port: number } | null;
}

/** The budget of one diagnosis. */
export interface PortBudget {
  /** This signal aborts at the deadline and at the close of the service. */
  readonly signal: AbortSignal;
  /** This method takes one probe of this count of bytes. It gives `false` when the budget has no place for it. */
  spend(bytes: number): boolean;
}

/** The action of a verdict, in the form that the service takes. */
export type PortAction =
  | { readonly kind: "none" }
  | { readonly kind: "retry" }
  | { readonly kind: "back-off"; readonly least: PortAmount }
  | { readonly kind: "change-path"; readonly prefer?: string | undefined }
  | { readonly kind: "change-copy" }
  | { readonly kind: "wait-network"; readonly key: string }
  | { readonly kind: "stop"; readonly until: PortAmount | null };

/** The answer of the adapter to a failure. */
export interface PortVerdict {
  /** The id of the cause of the catalog that gave the action. */
  readonly cause: string;
  /** The probability from 0 to 1 that the kind of the action is correct, after the calibration map. */
  readonly confidence: number;
  readonly action: PortAction;
  /** The time on the clock, in milliseconds, at which the facts are old. */
  readonly until: number;
  /** The evidence, for example `tcp.connect refused`. No text names a host. */
  readonly facts: readonly string[];
}

/** The diagnosis port of a service, with netdiag in it. */
export interface RecoveryPort {
  key(failure: PortFailure): string;
  diagnose(failure: PortFailure, budget: PortBudget): Promise<PortVerdict>;
  recovered(key: string, budget: PortBudget): Promise<boolean>;
}

/** The visit of a failure: the hosts with their grants, and the options that differ from the options of the port. */
export interface PortVisit {
  readonly input: VisitInput;
  readonly options?: Partial<Omit<VisitOptions, "clock" | "signal" | "admit">> | undefined;
}

/** The options of `diagnosisPort`. */
export interface DiagnosisPortOptions {
  /** The clock of the service. Each time of a verdict is a time on it. */
  readonly clock: Clock;
  /**
   * This function gives the visit of a failure. The caller owns the scope: the grants of the input tell each host that
   * gets a packet. `null` starts no probe, and the verdict has no action.
   */
  readonly visitOf: (failure: PortFailure) => PortVisit | null;
  /** The time that the facts of a verdict hold, in milliseconds. The default is `DEFAULT_HOLD_MS`. */
  readonly holdMs?: number | undefined;
  /** The time that a stop with no time of its own holds, in milliseconds. The default is `DEFAULT_STOP_MS`. */
  readonly stopMs?: number | undefined;
  /** The policy of the action. The default is `STANDARD_POLICY`. */
  readonly policy?: ActionPolicy | undefined;
  /** The hasher of the history of the caller, for a visit with a history. */
  readonly history?: HistoryHasher | undefined;
}

/** The time that the facts of a verdict hold: one minute, in milliseconds. */
export const DEFAULT_HOLD_MS = 60_000;

/** The time that a stop with no time of its own holds: one hour, in milliseconds. Then the service asks again. */
export const DEFAULT_STOP_MS = 3_600_000;

/** The name of the span of each question to the adapter. The spans of its probes are its children. */
export const RECOVERY_SPAN = "netdiag recovery";

/** The schemes that a visit can examine, and the scheme of the HTTP request of the visit. */
export const WEB_SCHEMES: Readonly<Record<string, "http" | "https">> = { http: "http", https: "https", ws: "http", wss: "https" };

/** One echo request and its reply have 98 bytes each on Ethernet. */
const ECHO_BYTES = 196;
/** An ARP search has two broadcast requests of 60 bytes at most, and an answer to each. */
const ARP_BYTES = 240;
/** A DNS query with its reply over UDP has at most this count of bytes. */
const DNS_BYTES = 1024;
/** The certificates and the headers of one HTTPS request have approximately this count of bytes at most. */
const HANDSHAKE_BYTES = 16_384;
/** The count of hops of a usual long path, for the echo requests of `mtr`. */
const PATH_HOPS = 30;
/** A probe with no rule here gets this count of bytes, for example an MTU search or a lookup. */
const OTHER_BYTES = 131_072;

/**
 * This function gives the bytes that a probe can move, as a high estimate from its input. The adapter takes them from
 * the budget before the probe starts.
 */
export function probeBytes(id: string, input: unknown): number {
  const fields = (typeof input === "object" && input !== null ? input : {}) as Readonly<Record<string, unknown>>;
  const count = (name: string, fallback: number): number => (typeof fields[name] === "number" ? fields[name] : fallback);
  switch (id) {
    case "dns.query":
      return count("tries", DNS_TRIES) * DNS_BYTES;
    case "icmp.ping":
      return count("count", DEFAULT_PING_COUNT) * ECHO_BYTES;
    case "ip.duplicate":
      return ARP_BYTES;
    case "path.mtr":
      return count("cycles", DEFAULT_MTR_CYCLES) * PATH_HOPS * ECHO_BYTES;
    case "http.request":
      return count("maxBytes", DEFAULT_MAX_BYTES) + HANDSHAKE_BYTES;
    default:
      return OTHER_BYTES;
  }
}

/**
 * This function gives the key of a wait: the part of the network that is down. The loops of all targets wait on one
 * key for the network of the host and for its provider. A resolver has a key of its own for each address.
 */
export function waitKey(on: WaitOn, input: VisitInput): string {
  return on === "resolver" && input.resolver !== undefined ? `resolver ${formatTarget(target(input.resolver.address, input.resolver.port ?? 53))}` : on;
}

const ms = (value: number): PortAmount => ({ value, unit: "ms" });

function portAction(action: Action, input: VisitInput): PortAction {
  switch (action.kind) {
    case "back-off":
      return { kind: "back-off", least: ms(action.leastMs) };
    case "wait-network":
      return { kind: "wait-network", key: waitKey(action.on, input) };
    case "stop":
      return { kind: "stop", until: action.forMs === null ? null : ms(action.forMs) };
    default:
      return action;
  }
}

const evidenceText = (item: Evidence): string => `${item.primary ? "" : "reference "}${item.feature} ${item.value}`;

/** The result of one visit for the port: the action, its cause, and `cut` for a visit that the budget stopped. */
interface Finding {
  readonly cause: string;
  readonly confidence: number;
  readonly action: Action;
  readonly facts: readonly string[];
  readonly cut: boolean;
}

/**
 * This function makes the diagnosis port of a service from netdiag.
 *
 * - The key of a failure is its scheme, its host and its port. Thus the failures of one target share one diagnosis.
 * - A diagnosis visits the target, reads the evidence, and takes the action with the least expected cost.
 * - The adapter takes the bytes of each active probe from the budget. After the first refusal it starts no more probe,
 *   and it gives the action of the evidence that it has.
 * - A failure with no target, with a scheme that is not in `WEB_SCHEMES` or with no visit gives the action `none`.
 * - `recovered` repeats the visit that gave the wait. The network is back when the visit ends and its action is not a
 *   wait on the same key. A key that no verdict gave is not a wait, thus the answer is `true`.
 *
 * The service holds the floors, the park and the count of probes. It gives them to each port.
 */
export function diagnosisPort(options: DiagnosisPortOptions): RecoveryPort {
  const { clock, visitOf } = options;
  const holdMs = options.holdMs ?? DEFAULT_HOLD_MS;
  const stopMs = options.stopMs ?? DEFAULT_STOP_MS;
  for (const [name, value] of [["holdMs", holdMs], ["stopMs", stopMs]] as const) {
    if (!Number.isFinite(value) || value <= 0) throw new RangeError(`The option ${name} is ${value}. It must be a finite number over 0.`);
  }
  const policy = options.policy ?? STANDARD_POLICY;
  /** The visit of each wait, for `recovered`. The keys are the parts of the network and the resolvers, so the map stays small. */
  const waits = new Map<string, { readonly visit: PortVisit; readonly scheme: "http" | "https" }>();

  async function find(visit: PortVisit, scheme: "http" | "https", budget: PortBudget): Promise<Finding> {
    let cut = false;
    const admit = (probe: Probe<unknown, unknown>, input: unknown): boolean => {
      const place = budget.spend(probeBytes(probe.id, input));
      cut ||= !place;
      return place;
    };
    const facts: Fact[] = [];
    const primary = new Set<string>();
    for await (const step of visitTarget(visit.input, { scheme, ...visit.options, clock, signal: budget.signal, admit })) {
      if (step.kind !== "fact") continue;
      facts.push(step.fact);
      if (step.role === "target") primary.add(step.fact.id);
    }
    const reading = readEvidence(facts, { primary: (fact) => primary.has(fact.id), gateway: visit.input.gateway, history: options.history });
    const diagnosis = diagnose(STANDARD_CATALOG, reading.evidence);
    const { action, confidence } = chooseAction(STANDARD_CATALOG, diagnosis, STANDARD_ACTIONS, policy);
    // The cause of the verdict is the most probable cause whose action has the chosen kind. The first cause of the
    // diagnosis can have a different action.
    const masses = new Map<string, number>();
    for (const { rule, probability } of ruledVariants(diagnosis, STANDARD_ACTIONS, policy.calibration)) {
      if (rule.action.kind === action.kind) masses.set(rule.cause, (masses.get(rule.cause) ?? 0) + probability);
    }
    const [cause = UNKNOWN] = [...masses].sort((a, b) => b[1] - a[1]).map(([id]) => id);
    return { cause, confidence, action, facts: diagnosis.used.map(evidenceText), cut: cut || budget.signal.aborted };
  }

  /** This function does the work in a span. An error gives the span the status `error`, with no text of a host. */
  function spanned<T>(work: (tell: (name: string, value: string | number | boolean) => void) => Promise<T>): Promise<T> {
    return trace.getTracer(PROBE_TRACER).startActiveSpan(RECOVERY_SPAN, async (span) => {
      try {
        return await work((name, value) => void span.setAttribute(`netdiag.recovery.${name}`, value));
      } catch (thrown) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: "The diagnosis failed." });
        throw thrown;
      } finally {
        span.end();
      }
    });
  }

  return {
    key: ({ target: peer }) => (peer === null ? "none" : `${peer.scheme}://${formatTarget(target(peer.host, peer.port))}`),
    diagnose: (failure, budget) =>
      spanned(async (tell) => {
        tell("question", "diagnose");
        const scheme = failure.target === null || !Object.hasOwn(WEB_SCHEMES, failure.target.scheme) ? undefined : WEB_SCHEMES[failure.target.scheme];
        const visit = scheme === undefined ? null : visitOf(failure);
        if (scheme === undefined || visit === null) {
          tell("action", "none");
          return { cause: UNKNOWN, confidence: 0, action: { kind: "none" }, until: clock.now() + holdMs, facts: [] };
        }
        const { cause, confidence, action: chosen, facts, cut } = await find(visit, scheme, budget);
        const action = portAction(chosen, visit.input);
        if (action.kind === "wait-network") waits.set(action.key, { visit, scheme });
        tell("cause", cause);
        tell("action", action.kind);
        tell("confidence", confidence);
        tell("cut", cut);
        // The service ends a park at `until` at the latest, thus a stop holds for its own time.
        const hold = chosen.kind === "stop" ? Math.max(holdMs, chosen.forMs ?? stopMs) : holdMs;
        return { cause, confidence, action, until: clock.now() + hold, facts };
      }),
    recovered: (key, budget) =>
      spanned(async (tell) => {
        tell("question", "recovered");
        const wait = waits.get(key);
        let back = true;
        if (wait !== undefined) {
          const { action, cut } = await find(wait.visit, wait.scheme, budget);
          back = !cut && !(action.kind === "wait-network" && waitKey(action.on, wait.visit.input) === key);
          if (back) waits.delete(key);
        }
        tell("back", back);
        return back;
      }),
  };
}
