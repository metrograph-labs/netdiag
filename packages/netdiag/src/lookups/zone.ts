/**
 * The probe of the DNS zones of names. For each name, it finds the zone that holds the name, the primary server of the
 * zone and its name servers. A name with a CNAME record depends on the zone of the target too, so the probe follows
 * each alias.
 *
 * The probe sends each query through a port, `ZoneResolve`. Thus this module has no DNS client and no module of Node.
 * The root entry gives `nodeResolveZone`, a port over `node:dns`.
 *
 * The walk of a name:
 *
 * 1. A query for the CNAME record of the name gives its alias, if it has one.
 * 2. A query for the SOA record of the name, then of each parent name, finds the zone. The first name with an SOA
 *    record is the apex of the zone. `nodata` and `nxdomain` go to the parent name. Each other outcome stops the walk.
 * 3. A query for the NS records of the zone gives its name servers.
 *
 * @packageDocumentation
 */
import { canonicalAddress, ipVersion } from "../address/index.ts";
import { observe, type Observation } from "../fact.ts";
import { DNS_ZONE, type DnsOutcome, type NameZone } from "../kinds.ts";
import { defineProbe, type Probe } from "../probe.ts";
import { triesOf } from "../probes/tries.ts";
import { formatTarget, target, type Target } from "../target.ts";

/** The record types of the queries of the probe of the zones. */
export type ZoneRecordType = "CNAME" | "SOA" | "NS";

/** One query of the probe of the zones. */
export interface ZoneQuery {
  /** The name of the query, in lower case, with no final dot. */
  readonly name: string;
  readonly type: ZoneRecordType;
  /** The IP address of the resolver. */
  readonly resolver: string;
  /** The port of the resolver. */
  readonly port: number;
  /** The time limit of the query, in milliseconds. The tries share it. */
  readonly timeoutMs: number;
  /** The count of tries of the query. Only a loss starts a new try. The default is `DNS_TRIES`. */
  readonly tries?: number | undefined;
}

/** The SOA record of a zone. */
export interface SoaRecord {
  /** The primary name server (MNAME). */
  readonly primary: string;
  /** The mailbox of the operator (RNAME), in the form of a name. */
  readonly hostmaster: string;
  readonly serial: number;
}

/** The answer of a resolver to one query of the probe of the zones. */
export interface ZoneAnswer {
  /**
   * The outcome of the query. A port gives `nodata` for an answer with no record of the type, also when the answer has
   * only a CNAME record.
   */
  readonly outcome: DnsOutcome;
  /** The SOA record of the outcome `ok` of a query of the type `SOA`. */
  readonly soa?: SoaRecord | undefined;
  /** The names of the outcome `ok` of a query of the type `NS` or `CNAME`. */
  readonly names?: readonly string[] | undefined;
  /** The error code of a query with no records, for example `ENOTFOUND`. */
  readonly code?: string | undefined;
}

/**
 * The port of the probe of the zones. The port sends one query to the resolver, and gives the answer.
 *
 * The port gives each outcome of the query as data. It throws only when the signal stops the query.
 */
export type ZoneResolve = (query: ZoneQuery, signal: AbortSignal) => Promise<ZoneAnswer>;

/** The input of the probe of the zones. */
export interface ZoneInput {
  /** The names to look up, for example the host names of the URLs of a service. */
  readonly names: readonly string[];
  /** The IP address of the DNS resolver. */
  readonly resolver: string;
  /** The port of the resolver. The default is 53. */
  readonly port?: number | undefined;
  /** The time limit of each query, in milliseconds. The default is `DEFAULT_ZONE_TIMEOUT_MS`. */
  readonly timeoutMs?: number | undefined;
  /** The count of tries of each query. The default is `DNS_TRIES`. */
  readonly tries?: number | undefined;
}

/** One query of a walk and its answer. A query with no answer has an error. */
export interface ZoneStep {
  readonly name: string;
  readonly type: ZoneRecordType;
  readonly answer?: ZoneAnswer | undefined;
  readonly error?: string | undefined;
}

/** The walk of one name: its queries in order. */
export interface ZoneLookup {
  readonly name: string;
  readonly steps: readonly ZoneStep[];
}

/** The raw output of the probe of the zones: the walk of each name and of each alias. */
export interface ZoneRaw {
  /** The resolver, as `address:port`. */
  readonly resolver: string;
  readonly lookups: readonly ZoneLookup[];
}

/** The id of the probe of the zones. */
export const ZONE_PROBE_ID = "dns.zone";

/** The default time limit of each query, in milliseconds. */
export const DEFAULT_ZONE_TIMEOUT_MS = 5000;

/** The largest number of names in the input of the probe of the zones. */
export const MAX_ZONE_NAMES = 64;

/** The largest number of aliases that the probe follows from one name of the input. */
export const MAX_ZONE_ALIASES = 8;

/** The largest number of names in one answer of the type `NS` or `CNAME`. */
const MAX_ANSWER_NAMES = 32;

/** The outcomes that send the walk to the parent name. */
const UP: ReadonlySet<DnsOutcome> = new Set<DnsOutcome>(["nodata", "nxdomain"]);

/**
 * This function gives a name in lower case with no final dot, or `undefined` for a text that is not a DNS name. A DNS
 * name has 253 characters or fewer, and each label has 1 to 63 letters, digits, hyphens or underscores.
 */
export function zoneName(text: string): string | undefined {
  const name = text.trim().toLowerCase().replace(/\.$/, "");
  if (name.length === 0 || name.length > 253) return undefined;
  return name.split(".").every((label) => /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/.test(label)) ? name : undefined;
}

function namesOf(input: ZoneInput): string[] {
  if (input.names.length > MAX_ZONE_NAMES) throw new RangeError(`The input has ${input.names.length} names. The probe looks up ${MAX_ZONE_NAMES} names or fewer.`);
  return [
    ...new Set(
      input.names.map((text) => {
        const name = zoneName(text);
        if (name === undefined) throw new TypeError(`"${text}" is not a DNS name.`);
        return name;
      }),
    ),
  ];
}

function resolverOf(input: ZoneInput): Target {
  const address = canonicalAddress(input.resolver);
  if (ipVersion(address) === 0) throw new TypeError(`"${input.resolver}" is not an IP address of a resolver.`);
  const port = input.port ?? 53;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new RangeError(`${port} is not a port from 1 to 65535.`);
  return target(address, port);
}

function timeoutOf(input: ZoneInput): number {
  const limit = input.timeoutMs ?? DEFAULT_ZONE_TIMEOUT_MS;
  if (!Number.isFinite(limit) || limit <= 0) throw new RangeError(`The time limit ${limit} is not a positive number of milliseconds.`);
  return limit;
}

function messageOf(thrown: unknown): string {
  return thrown instanceof Error ? thrown.message : String(thrown);
}

/** The next query of a walk, or the fact of the walk when it is complete. */
export type ZoneDecision = { readonly next: { readonly name: string; readonly type: ZoneRecordType } } | { readonly zone: NameZone };

function failure(step: ZoneStep): string {
  if (step.error !== undefined || step.answer === undefined) return step.error ?? `The ${step.type} query of ${step.name} gave no answer.`;
  const code = step.answer.code === undefined ? "" : ` (${step.answer.code})`;
  return `The ${step.type} query of ${step.name} gave the outcome ${step.answer.outcome}${code}.`;
}

function cleanNames(names: readonly string[] | undefined): string[] | undefined {
  if (names === undefined || names.length === 0 || names.length > MAX_ANSWER_NAMES) return undefined;
  const clean = names.map(zoneName);
  return clean.every((name): name is string => name !== undefined) ? [...new Set(clean)].sort() : undefined;
}

/**
 * This function gives the next query of the walk of a name, or the fact of the walk. It is pure: the probe uses it
 * after each answer, and the parse of the raw output uses it again with all the steps.
 */
export function decideZone(name: string, steps: readonly ZoneStep[]): ZoneDecision {
  const failed = (detail: string, more: Partial<NameZone> = {}): ZoneDecision => ({ zone: { name, outcome: "failed", ...more, detail } });
  const [cname, ...rest] = steps;
  if (cname === undefined) return { next: { name, type: "CNAME" } };
  const cnameAnswer = cname.answer;
  if (cnameAnswer === undefined || (cnameAnswer.outcome !== "ok" && !UP.has(cnameAnswer.outcome))) return failed(failure(cname));
  const aliases = cnameAnswer.outcome === "ok" ? cleanNames(cnameAnswer.names) : [];
  if (aliases === undefined) return failed(`The CNAME query of ${name} gave no usable name.`);
  const alias = aliases.length === 0 ? {} : { alias: aliases[0] };
  const labels = name.split(".");
  let at = 0;
  for (const step of rest) {
    if (step.type === "NS") break;
    const answer = step.answer;
    if (answer === undefined || (answer.outcome !== "ok" && !UP.has(answer.outcome))) return failed(failure(step), alias);
    if (answer.outcome === "ok") {
      const soa = answer.soa;
      const primary = soa === undefined ? undefined : zoneName(soa.primary);
      if (soa === undefined || primary === undefined) return failed(`The SOA query of ${step.name} gave no usable SOA record.`, alias);
      const zone = { zone: step.name, primary, hostmaster: soa.hostmaster.toLowerCase().replace(/\.$/, ""), serial: soa.serial, ...alias };
      const ns = rest.find((other) => other.type === "NS");
      if (ns === undefined) return { next: { name: step.name, type: "NS" } };
      const nsAnswer = ns.answer;
      if (nsAnswer === undefined || nsAnswer.outcome !== "ok") return failed(failure(ns), zone);
      const nameservers = cleanNames(nsAnswer.names);
      if (nameservers === undefined) return failed(`The NS query of ${step.name} gave no usable name.`, zone);
      return { zone: { name, outcome: "found", ...zone, nameservers } };
    }
    at += 1;
  }
  if (at >= labels.length) return failed(`No name from ${name} to its last label has an SOA record.`, alias);
  return { next: { name: labels.slice(at).join("."), type: "SOA" } };
}

/**
 * This function makes the probe of the zones. The probe is active. Its peer is the resolver: the names of the queries
 * go to the resolver, and the resolver asks the servers of each zone.
 *
 * - The probe looks up each name of the input, and the alias of each name, `MAX_ZONE_ALIASES` aliases or fewer for one name.
 * - The probe sends one query at a time. A name with `n` labels needs `n + 2` queries or fewer.
 */
export function zoneProbe(resolve: ZoneResolve): Probe<ZoneInput, ZoneRaw> {
  return defineProbe<ZoneInput, ZoneRaw>({
    id: ZONE_PROBE_ID,
    version: "1",
    summary: "The DNS zone of each name and of each alias: the apex from SOA queries, and the name servers of the zone.",
    layer: "dns",
    mode: "active",
    kinds: [DNS_ZONE],
    peers(input): readonly Target[] {
      namesOf(input);
      timeoutOf(input);
      triesOf(input.tries);
      return [resolverOf(input)];
    },
    available: () => Promise.resolve({ available: true }),
    async run(input, context): Promise<ZoneRaw> {
      const resolver = resolverOf(input);
      const timeoutMs = timeoutOf(input);
      const tries = triesOf(input.tries);
      const port = resolver.port ?? 53;
      const ask = async (name: string, type: ZoneRecordType): Promise<ZoneStep> => {
        try {
          return { name, type, answer: await resolve({ name, type, resolver: resolver.host, port, timeoutMs, tries }, context.signal) };
        } catch (thrown) {
          if (context.signal.aborted) throw thrown;
          return { name, type, error: messageOf(thrown) };
        }
      };
      const lookups: ZoneLookup[] = [];
      const seen = new Set<string>();
      for (const first of namesOf(input)) {
        let name: string | undefined = first;
        for (let hop = 0; name !== undefined && hop <= MAX_ZONE_ALIASES && !seen.has(name); hop += 1) {
          seen.add(name);
          const steps: ZoneStep[] = [];
          for (let decision = decideZone(name, steps); "next" in decision; decision = decideZone(name, steps)) {
            steps.push(await ask(decision.next.name, decision.next.type));
          }
          lookups.push({ name, steps });
          const result = decideZone(name, steps);
          name = "zone" in result ? result.zone.alias : undefined;
        }
      }
      return { resolver: formatTarget(resolver), lookups };
    },
    parse(raw): readonly Observation[] {
      return raw.lookups.map((lookup) => {
        const decision = decideZone(lookup.name, lookup.steps);
        const zone: NameZone = "zone" in decision ? decision.zone : { name: lookup.name, outcome: "failed", detail: `The walk of ${lookup.name} is not complete.` };
        return observe(DNS_ZONE, target(lookup.name), zone);
      });
    },
  });
}
