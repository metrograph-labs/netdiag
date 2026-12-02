import { getServers } from "node:dns";
import { realClock, type Clock } from "@mark1russell7/algebra/clock";
import { lookupNames, nodeResolveZone, parseTarget, type NamesReport, type RdapGet, type TlsProbeOptions, type WhoisQuery, type ZoneResolve } from "@mark1russell7/netdiag";
import { systemRdap } from "./rdap.ts";
import { packageVersion } from "./version.ts";
import { systemWhois } from "./whois.ts";

// The command `names`: the parts of each name of a service. The lookup sends each name to the DNS resolver, to the
// bootstrap host of IANA and to the registry of the name in RDAP, and one TLS handshake to the first address of the name.
// A zone of a top-level domain with no RDAP server goes to the WHOIS server of IANA and to the WHOIS server of its registry.

/** The options of the command `names`. */
export interface NamesCommandOptions {
  /** The names, for example the host names of the URLs of a service. */
  readonly names: readonly string[];
  /** The address of the DNS resolver, with an optional port. The default is the first resolver of this computer. */
  readonly resolver?: string | undefined;
  /** `false` sends no TLS handshake, so the result has no CA. The default is `true`. */
  readonly tls?: boolean | undefined;
}

/** The parts of the computer that the command `names` uses. A test gives its own parts. */
export interface NamesDeps {
  readonly clock: Clock;
  /** The DNS resolvers of the computer, in the form of `getServers()` of `node:dns`. */
  readonly resolvers: readonly string[];
  /** The port of the queries of the zones. */
  readonly resolveZone: ZoneResolve;
  /** The port of the lookups in RDAP. Without it, the result has no registrar. */
  readonly rdap?: RdapGet | undefined;
  /** The port of the lookups in WHOIS. Without it, a zone of a top-level domain with no RDAP server has no registrar. */
  readonly whois?: WhoisQuery | undefined;
  /** The trust stores of the TLS handshakes. The default is the roots of Node.js. */
  readonly tls?: TlsProbeOptions | undefined;
  readonly signal?: AbortSignal | undefined;
}

/** This function gives the parts of this computer: the clock, the DNS resolvers, the zone port over `node:dns`, the RDAP port and the WHOIS port. */
export function systemNamesDeps(): NamesDeps {
  return { clock: realClock, resolvers: getServers(), resolveZone: nodeResolveZone, rdap: systemRdap(packageVersion()), whois: systemWhois() };
}

/**
 * This function looks up the parts of each name. It throws a `RangeError` before the first probe when the resolver is
 * not an IP address or the computer has no resolver.
 */
export async function names(options: NamesCommandOptions, deps: NamesDeps): Promise<NamesReport> {
  const text = options.resolver ?? deps.resolvers[0];
  if (text === undefined) throw new RangeError("This computer has no DNS resolver. Give one with --resolver.");
  const parsed = parseTarget(text);
  if (parsed.tag === "err" || parsed.value.kind === "name") throw new RangeError(`The DNS resolver "${text}" is not an IP address.`);
  const resolver = parsed.value.port === undefined ? { address: parsed.value.host } : { address: parsed.value.host, port: parsed.value.port };
  return lookupNames(
    { names: options.names, resolver },
    { clock: deps.clock, resolveZone: deps.resolveZone, rdap: deps.rdap, whois: deps.whois, tls: options.tls === false ? false : deps.tls, signal: deps.signal },
  );
}

/** This function gives the text of the result of the command `names`: one block for each name, then the problems of the probe runs. */
export function formatNames(report: NamesReport): string {
  const lines: string[] = [];
  for (const record of report.names) {
    lines.push(record.name);
    if (record.chain.length > 1) lines.push(`  aliases: ${record.chain.slice(1).join(" -> ")}`);
    for (const link of record.zones) {
      const registration = link.registration;
      const registrar =
        registration === undefined ? "" : registration.outcome === "found" ? `, registrar ${registration.registrar ?? "not named"} (${registration.domain ?? link.zone})` : `, registration ${registration.outcome}`;
      lines.push(`  zone ${link.zone} (holds ${link.holds})${registrar}`);
      lines.push(`    name servers: ${link.nameservers.join(", ")}`);
    }
    const certificate = record.certificate;
    if (certificate !== undefined) {
      const problem = certificate.problem === undefined ? "" : `, problem ${certificate.problem}`;
      lines.push(`  root CA: ${certificate.rootOrganization ?? certificate.root ?? "not named"} (trust ${certificate.trust}${problem})`);
    }
    for (const problem of record.problems) lines.push(`  problem: ${problem}`);
  }
  for (const problem of report.problems) lines.push(`problem: ${problem}`);
  return lines.join("\n");
}
