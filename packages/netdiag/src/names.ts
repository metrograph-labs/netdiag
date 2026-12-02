import type { Clock } from "@mark1russell7/algebra/clock";
import { factsOf, type Fact } from "./fact.ts";
import { DNS_ANSWER, DNS_REGISTRATION, DNS_ZONE, TLS_HANDSHAKE, type CertProblem, type DomainRegistration, type NameZone, type RecordType, type Trust } from "./kinds.ts";
import { registrationGrants, whoisGrants } from "./lookups/grants.ts";
import type { RdapGet } from "./lookups/owner.ts";
import { RDAP_DOMAIN_REGISTRIES } from "./lookups/rdap.ts";
import { registrationProbe, type RegistrationInput, type RegistrationRaw } from "./lookups/registration.ts";
import { WHOIS_SERVERS, whoisProbe, type WhoisInput, type WhoisQuery, type WhoisRaw } from "./lookups/whois.ts";
import { MAX_ZONE_NAMES, zoneName, zoneProbe, type ZoneInput, type ZoneRaw, type ZoneResolve } from "./lookups/zone.ts";
import { DNS_PROBE, tlsProbe, type DnsInput, type DnsRaw, type TlsInput, type TlsProbeOptions, type TlsRaw } from "./probes/native.ts";
import type { Probe } from "./probe.ts";
import { createRunner, type ProbeOutcome } from "./run.ts";
import { namedGrant, resolvedGrant, scopeOf, type Grant } from "./scope.ts";
import { target } from "./target.ts";
import { describeOutcome } from "./visit.ts";
import type { VisitResolver } from "./visit-types.ts";

// The lookup of the names of a service: the DNS zone of each name and of each alias, the registrar of each zone, and
// the root CA of the certificate of each name. A zone of a top-level domain with no RDAP server gets its registrar from WHOIS. A model of the parts of a service reads these facts: a name needs its
// zones, each zone needs its registrar and its name servers, and a name with TLS needs the CA of its root.

/** The probes of a lookup of names. A test gives its own probes, with the parse of the real probes. */
export interface NamesProbes {
  readonly zone: Probe<ZoneInput, ZoneRaw>;
  readonly registration: Probe<RegistrationInput, RegistrationRaw>;
  readonly whois: Probe<WhoisInput, WhoisRaw>;
  readonly dns: Probe<DnsInput, DnsRaw>;
  readonly tls: Probe<TlsInput, TlsRaw>;
}

/** The input of a lookup of names. */
export interface NamesInput {
  /** The names, for example the host names of the URLs of a service. `MAX_ZONE_NAMES` names or fewer. */
  readonly names: readonly string[];
  /** The DNS resolver of the queries of the zones and of the addresses. */
  readonly resolver: VisitResolver;
  /** The hosts of the registries that the lookup can send names to. The default is `RDAP_DOMAIN_REGISTRIES`. */
  readonly registries?: readonly string[] | undefined;
  /** The hosts of the WHOIS servers that the lookup can send names to. The default is `WHOIS_SERVERS`. */
  readonly whoisServers?: readonly string[] | undefined;
  /** The port of the TLS handshake with each name. The default is 443. */
  readonly tlsPort?: number | undefined;
}

/** The options of a lookup of names. */
export interface NamesOptions {
  readonly clock: Clock;
  /** The port of the queries of the zones, for example `nodeResolveZone`. */
  readonly resolveZone: ZoneResolve;
  /** The port of the lookups in RDAP. Without it, the lookup finds no registrar. */
  readonly rdap?: RdapGet | undefined;
  /** The port of the lookups in WHOIS, for the zones of a top-level domain with no RDAP server. Without it, such a zone has no registrar. */
  readonly whois?: WhoisQuery | undefined;
  /** The trust stores of the TLS handshakes. `false` starts no handshake, so the lookup finds no CA. */
  readonly tls?: TlsProbeOptions | false | undefined;
  /** The probes that replace the real probes. */
  readonly probes?: Partial<NamesProbes> | undefined;
  /** The time limit of each DNS query, in milliseconds. */
  readonly dnsTimeoutMs?: number | undefined;
  /** The count of tries of each DNS query. */
  readonly dnsTries?: number | undefined;
  /** The time limit of each TLS handshake, in milliseconds. */
  readonly tlsTimeoutMs?: number | undefined;
  /** The wall-clock time of the start of the runner, as an ISO 8601 text. */
  readonly wall?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}

/** One zone of a name: the zone that holds the name or one of its aliases. */
export interface NameZoneLink {
  /** The apex of the zone. */
  readonly zone: string;
  /** The name of the chain that the zone holds: the name or one of its aliases. */
  readonly holds: string;
  readonly nameservers: readonly string[];
  /** The registration of the zone, when the lookup asked RDAP or WHOIS. */
  readonly registration?: DomainRegistration | undefined;
}

/** The certificate of a name, from one TLS handshake. */
export interface NameCertificate {
  readonly address: string;
  readonly issuerOrganization?: string | undefined;
  /** The subject of the root of the chain. */
  readonly root?: string | undefined;
  /** The organization of the root of the chain: the CA that the name needs. */
  readonly rootOrganization?: string | undefined;
  readonly trust: Trust;
  readonly problem?: CertProblem | undefined;
}

/** The parts of one name. */
export interface NameRecord {
  readonly name: string;
  /** The name, then each alias in the order of the CNAME records. */
  readonly chain: readonly string[];
  /** The zones of the chain, each one time, in the order of the chain. */
  readonly zones: readonly NameZoneLink[];
  readonly certificate?: NameCertificate | undefined;
  /** The problems of the name: a zone that failed, a registration that failed or a handshake with no certificate. */
  readonly problems: readonly string[];
}

/** The result of a lookup of names. */
export interface NamesReport {
  readonly names: readonly NameRecord[];
  /** Each fact of the lookup. */
  readonly facts: readonly Fact[];
  /** The problems of the probe runs. */
  readonly problems: readonly string[];
}

/** The record types of the address query of a name, in their order. The lookup sends the second only when the first gives no address. */
const ADDRESS_RECORDS: readonly RecordType[] = ["A", "AAAA"];

function namesOf(input: NamesInput): string[] {
  if (input.names.length > MAX_ZONE_NAMES) throw new RangeError(`The input has ${input.names.length} names. The lookup takes ${MAX_ZONE_NAMES} names or fewer.`);
  const names = input.names.map((text) => {
    const name = zoneName(text);
    if (name === undefined) throw new TypeError(`"${text}" is not a DNS name.`);
    return name;
  });
  return [...new Set(names)];
}

/**
 * This function looks up the parts of each name. They are the zones of the name and of its aliases, and the
 * registration of each zone. The registration comes from RDAP, or from WHOIS when RDAP has no server for the zone. One TLS handshake
 * gives the certificate of the name.
 *
 * - The scope grants the resolver and each address that the resolver gives for a name.
 * - The scope also grants the hosts of RDAP when `rdap` is given, and the hosts of WHOIS when `whois` is also given.
 * - The handshake goes to the first address of the name, with the name for SNI.
 * - It throws before the first probe for a name that is not a DNS name or for a resolver that is not an IP address.
 */
export async function lookupNames(input: NamesInput, options: NamesOptions): Promise<NamesReport> {
  const names = namesOf(input);
  const registries = input.registries ?? RDAP_DOMAIN_REGISTRIES;
  const given = options.probes ?? {};
  const zone = given.zone ?? zoneProbe(options.resolveZone);
  const registration = given.registration ?? (options.rdap === undefined ? undefined : registrationProbe(options.rdap));
  const whoisServers = input.whoisServers ?? WHOIS_SERVERS;
  const whois = registration === undefined ? undefined : (given.whois ?? (options.whois === undefined ? undefined : whoisProbe(options.whois)));
  const dns = given.dns ?? DNS_PROBE;
  const tls = options.tls === false ? undefined : (given.tls ?? tlsProbe(options.tls));
  const resolver = target(input.resolver.address);
  if (resolver.kind === "name") throw new TypeError(`"${input.resolver.address}" is not an IP address of a resolver.`);
  const grants: Grant[] = [namedGrant(resolver, "the DNS resolver")];
  if (registration !== undefined) grants.push(...registrationGrants("the registrations of the names", registries));
  if (whois !== undefined) grants.push(...whoisGrants("the registrations of the names", whoisServers));
  const scope = scopeOf(grants);
  if (scope.tag === "err") throw new RangeError(`The grants of the lookup have problems: ${scope.error.join(" ")}`);
  const runner = createRunner({ scope: scope.value, clock: options.clock, wall: options.wall });
  const problems: string[] = [];
  const run = async <I, R>(what: string, probe: Probe<I, R>, probeInput: I): Promise<readonly Fact[]> => {
    const outcome: ProbeOutcome<R> = await runner.run(probe, probeInput, options.signal);
    if (outcome.status === "done") return outcome.facts;
    problems.push(`The ${what} did not end: ${describeOutcome(outcome)}.`);
    return [];
  };
  const query = { resolver: input.resolver.address, port: input.resolver.port, timeoutMs: options.dnsTimeoutMs, tries: options.dnsTries };

  const zoneFacts = await run("lookup of the zones", zone, { names, ...query });
  const zones = [...new Set(factsOf(DNS_ZONE, zoneFacts).flatMap((fact) => (fact.value.outcome === "found" && fact.value.zone !== undefined ? [fact.value.zone] : [])))];
  if (registration !== undefined && zones.length > 0) {
    const facts = await run("lookup of the registrations", registration, { names: zones, registries });
    const unlisted = factsOf(DNS_REGISTRATION, facts).flatMap((fact) => (fact.value.outcome === "unlisted" ? [fact.value.name] : []));
    if (whois !== undefined && unlisted.length > 0) await run("lookup of the registrations in WHOIS", whois, { names: unlisted, servers: whoisServers });
  }

  if (tls !== undefined) {
    for (const name of names) {
      let answer: { readonly address: string; readonly fact: string } | undefined;
      for (const record of ADDRESS_RECORDS) {
        const facts = await run(`DNS query ${record} of ${name}`, dns, { name, record, ...query });
        const first = factsOf(DNS_ANSWER, facts).find((fact) => fact.value.addresses.length > 0);
        const address = first?.value.addresses[0];
        if (first !== undefined && address !== undefined) {
          answer = { address, fact: first.id };
          break;
        }
      }
      if (answer === undefined) {
        problems.push(`The DNS queries of ${name} gave no address, so the lookup sent no TLS handshake to it.`);
        continue;
      }
      runner.grant([resolvedGrant(name, answer.address, answer.fact)]);
      await run(`TLS handshake with ${name}`, tls, { address: answer.address, port: input.tlsPort, servername: name, timeoutMs: options.tlsTimeoutMs });
    }
  }
  const facts = runner.facts();
  return { names: nameRecords(names, facts), facts, problems };
}

/**
 * This function gives the parts of each name from the facts of a lookup. It is pure. It follows the alias of each zone
 * fact, `MAX_ZONE_NAMES` steps or fewer, and stops at a name that it has seen.
 */
export function nameRecords(names: readonly string[], facts: readonly Fact[]): NameRecord[] {
  const zoneOf = new Map<string, NameZone>(factsOf(DNS_ZONE, facts).map((fact) => [fact.value.name, fact.value]));
  // A later fact of a zone replaces an earlier fact that did not find it: a fact of WHOIS comes after the fact `unlisted` of RDAP.
  const registrationOf = new Map<string, DomainRegistration>();
  for (const { value } of factsOf(DNS_REGISTRATION, facts)) if (registrationOf.get(value.name)?.outcome !== "found") registrationOf.set(value.name, value);
  const handshakes = factsOf(TLS_HANDSHAKE, facts);
  return names.map((name): NameRecord => {
    const chain: string[] = [];
    const zones: NameZoneLink[] = [];
    const problems: string[] = [];
    for (let at: string | undefined = name; at !== undefined && !chain.includes(at) && chain.length < MAX_ZONE_NAMES; ) {
      chain.push(at);
      const found = zoneOf.get(at);
      if (found === undefined) problems.push(`The lookup has no zone of ${at}.`);
      else if (found.outcome === "failed") problems.push(`The zone of ${at} is not known: ${found.detail ?? "the walk failed"}`);
      else if (found.zone !== undefined && !zones.some((link) => link.zone === found.zone)) {
        const registration = registrationOf.get(found.zone);
        if (registration?.outcome === "failed") problems.push(`The registration of ${found.zone} is not known: ${registration.detail ?? "the lookup failed"}`);
        zones.push({ zone: found.zone, holds: at, nameservers: found.nameservers ?? [], ...(registration === undefined ? {} : { registration }) });
      }
      at = found?.alias;
    }
    const handshake = handshakes.find((fact) => fact.value.servername === name);
    const certificate = handshake?.value.certificate;
    if (handshake !== undefined && certificate === undefined) problems.push(`The TLS handshake with ${name} at ${handshake.value.address} gave no certificate: ${handshake.value.outcome}.`);
    const record: NameRecord = { name, chain, zones, problems };
    if (handshake === undefined || certificate === undefined) return record;
    return {
      ...record,
      certificate: {
        address: handshake.value.address,
        issuerOrganization: certificate.issuerOrganization,
        root: certificate.root,
        rootOrganization: certificate.rootOrganization,
        trust: certificate.trust,
        problem: certificate.problem,
      },
    };
  });
}
