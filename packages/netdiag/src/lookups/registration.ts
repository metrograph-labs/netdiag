/**
 * The probe of the registrations of names. For each name, it finds the registered domain that holds the name in RDAP.
 * The bootstrap of IANA gives the registry of the top-level domain. The answer of the registry gives the
 * registrar and the end of the registration.
 *
 * The probe sends each request through the port `RdapGet` of the probe of the owners. Thus this module has no HTTP
 * client and no module of Node.
 *
 * The walk of a name: the probe asks the registry for the shortest parent name below the top-level domain first,
 * then for each longer name. The first name that the registry knows is the registered domain. Thus the probe needs no
 * list of public suffixes, and the registry gets the full name only when it knows no shorter name.
 *
 * @packageDocumentation
 */
import { observe, type Observation } from "../fact.ts";
import { DNS_REGISTRATION, type DomainRegistration } from "../kinds.ts";
import { defineProbe, type Probe } from "../probe.ts";
import { canonicalHost, target, type Target } from "../target.ts";
import { RDAP_HEADERS, REDIRECTS, permitted, rdapExchange, rdapLimits, redirectOf, type RdapExchange, type RdapGet } from "./exchange.ts";
import { RDAP_DNS_BOOTSTRAP, RDAP_DOMAIN_REGISTRIES, dnsServiceFor, domainQuery, readDnsBootstrap, readDomain, secureBase, type DnsBootstrap } from "./rdap.ts";
import { zoneName } from "./zone.ts";

/** The input of the probe of the registrations. */
export interface RegistrationInput {
  /** The names to look up, for example the host names of the URLs of a service. */
  readonly names: readonly string[];
  /** The hosts of the registries that the probe can send requests to. The default is `RDAP_DOMAIN_REGISTRIES`. */
  readonly registries?: readonly string[] | undefined;
}

/** The options of the probe of the registrations. */
export interface RegistrationProbeOptions {
  /** The largest number of redirects for one query. The default is `DEFAULT_OWNER_REDIRECTS`. */
  readonly maxRedirects?: number | undefined;
  /** The largest length of a body, in UTF-16 code units. The default is `DEFAULT_RDAP_BODY`. */
  readonly maxBody?: number | undefined;
}

/** The raw output of the probe of the registrations: the exchange for the bootstrap file, and each other exchange one time, in order. */
export interface RegistrationRaw {
  /** The exchange for the bootstrap file. A run with no names has no exchange. */
  readonly bootstrap?: RdapExchange | undefined;
  readonly exchanges: readonly RdapExchange[];
}

/** The largest number of names in the input of the probe of the registrations. */
export const MAX_REGISTRATION_NAMES = 64;

/** The id of the probe of the registrations. */
export const REGISTRATION_PROBE_ID = "rdap.registration";

const IANA_HOST = new URL(RDAP_DNS_BOOTSTRAP).hostname;

/** The next request of the walk of a name, or the fact of the walk when it is complete. */
export type RegistrationDecision = { readonly next: URL } | { readonly registration: DomainRegistration };

/** The state of a run or of a parse: the bootstrap, and the exchange of each URL. */
export interface RegistrationState {
  /** The bootstrap, or the reason that it is not usable. */
  readonly bootstrap: DnsBootstrap | string;
  readonly find: (url: string) => RdapExchange | undefined;
  readonly registries: ReadonlySet<string>;
  readonly maxRedirects: number;
}

function namesOf(input: RegistrationInput): string[] {
  if (input.names.length > MAX_REGISTRATION_NAMES) throw new RangeError(`The input has ${input.names.length} names. The probe looks up ${MAX_REGISTRATION_NAMES} names or fewer.`);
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

function registriesOf(input: RegistrationInput): ReadonlySet<string> {
  return new Set((input.registries ?? RDAP_DOMAIN_REGISTRIES).map(canonicalHost));
}

/** This function gives the bootstrap from its exchange, or the reason that it is not usable. */
export function dnsBootstrapOf(exchange: RdapExchange | undefined): DnsBootstrap | string {
  if (exchange === undefined) return "The probe did not get the bootstrap of IANA for the domain names.";
  if (exchange.error !== undefined) return `The bootstrap of IANA for the domain names gave no answer: ${exchange.error}`;
  if (exchange.status !== 200 || exchange.body === undefined) return `The bootstrap of IANA for the domain names gave the status ${exchange.status ?? 0}.`;
  const read = readDnsBootstrap(exchange.body);
  return read.tag === "ok" ? read.value : read.error;
}

/**
 * This function gives the next request of the walk of a name, or the fact of the walk. It is pure: the probe uses it
 * before each request, and the parse of the raw output uses it again with all the exchanges.
 */
export function decideRegistration(name: string, state: RegistrationState): RegistrationDecision {
  const done = (value: Omit<DomainRegistration, "name">): RegistrationDecision => ({ registration: { name, ...value } });
  if (typeof state.bootstrap === "string") return done({ outcome: "failed", detail: state.bootstrap });
  const match = dnsServiceFor(state.bootstrap, name);
  const tld = name.split(".").at(-1) ?? name;
  if (match === undefined) return done({ outcome: "unlisted", detail: `The bootstrap of IANA gives no RDAP server for the top-level domain ${tld}.` });
  const base = secureBase(match.service);
  if (base === undefined) return done({ outcome: "unlisted", detail: `The RDAP server of ${match.entry} has no URL with https.` });
  if (!permitted(base, state.registries)) return done({ outcome: "unlisted", detail: `The registry ${base.hostname} of ${match.entry} is not in the permitted registries.` });
  const labels = name.split(".");
  const below = match.entry.split(".").length;
  if (labels.length <= below) return done({ outcome: "failed", detail: `${name} is a top-level domain of the bootstrap, not a registered domain.` });
  let registry = base.hostname;
  for (let count = below + 1; count <= labels.length; count += 1) {
    let url = domainQuery(base, labels.slice(-count).join("."));
    for (let hops = 0; ; hops += 1) {
      const exchange = state.find(url.href);
      if (exchange === undefined) return { next: url };
      registry = url.hostname;
      if (exchange.error !== undefined) return done({ outcome: "failed", registry, detail: exchange.error });
      if (exchange.status === 404) break;
      if (exchange.status === 200 && exchange.body !== undefined) {
        const read = readDomain(exchange.body);
        if (read.tag === "err") return done({ outcome: "failed", registry, detail: read.error });
        const { domain, nameservers, status, ...rest } = read.value;
        return done({ outcome: "found", domain, registry, ...rest, ...(nameservers.length === 0 ? {} : { nameservers }), ...(status.length === 0 ? {} : { status }) });
      }
      if (exchange.status === undefined || !REDIRECTS.has(exchange.status)) return done({ outcome: "failed", registry, detail: `${registry} gave the status ${exchange.status ?? 0}.` });
      const next = redirectOf(exchange, state.registries);
      if (next === undefined) return done({ outcome: "failed", registry, detail: `${registry} sent the lookup to a place that is not a permitted registry: ${exchange.location ?? "no location"}.` });
      if (hops + 1 > state.maxRedirects) return done({ outcome: "failed", registry, detail: `${registry} gave more than ${state.maxRedirects} redirects for ${name}.` });
      url = next;
    }
  }
  return done({ outcome: "unregistered", registry });
}

/**
 * This function makes the probe of the registrations. The probe is active: its peers are the host of the bootstrap of
 * IANA and each permitted registry. The lookups send the names to the registries, so the user names them in the scope.
 *
 * - The probe gets the bootstrap one time, and sends each different request one time. Names with the same domain share the requests.
 * - The probe follows a redirect only to a permitted registry with `https`, and `maxRedirects` times or fewer.
 * - The probe sends each request after the answer to the request before it. The port keeps the pace of each registry.
 */
export function registrationProbe(get: RdapGet, options: RegistrationProbeOptions = {}): Probe<RegistrationInput, RegistrationRaw> {
  const { maxRedirects, maxBody } = rdapLimits(options);
  return defineProbe<RegistrationInput, RegistrationRaw>({
    id: REGISTRATION_PROBE_ID,
    version: "1",
    summary: "The registered domain of each name, its registry, its registrar and the end of its registration, from a lookup in RDAP.",
    layer: "dns",
    mode: "active",
    kinds: [DNS_REGISTRATION],
    peers(input): readonly Target[] {
      namesOf(input);
      return [target(IANA_HOST, 443), ...[...registriesOf(input)].map((host) => target(host, 443))];
    },
    available: () => Promise.resolve({ available: true }),
    async run(input, context): Promise<RegistrationRaw> {
      const names = namesOf(input);
      if (names.length === 0) return { exchanges: [] };
      const bootstrap = await rdapExchange(get, maxBody, new URL(RDAP_DNS_BOOTSTRAP), { accept: "application/json" }, "the RDAP bootstrap of IANA for the domain names", context.signal);
      const exchanges = new Map<string, RdapExchange>();
      const state: RegistrationState = { bootstrap: dnsBootstrapOf(bootstrap), find: (url) => exchanges.get(url), registries: registriesOf(input), maxRedirects };
      for (const name of names) {
        for (let decision = decideRegistration(name, state); "next" in decision; decision = decideRegistration(name, state)) {
          const url = decision.next;
          exchanges.set(url.href, await rdapExchange(get, maxBody, url, RDAP_HEADERS, `the registration of ${url.pathname.split("/").at(-1) ?? name}`, context.signal));
        }
      }
      return { bootstrap, exchanges: [...exchanges.values()] };
    },
    parse(raw, input): readonly Observation[] {
      const exchanges = new Map(raw.exchanges.map((exchange) => [exchange.url, exchange]));
      const state: RegistrationState = { bootstrap: dnsBootstrapOf(raw.bootstrap), find: (url) => exchanges.get(url), registries: registriesOf(input), maxRedirects };
      return namesOf(input).map((name) => {
        const decision = decideRegistration(name, state);
        const value: DomainRegistration = "registration" in decision ? decision.registration : { name, outcome: "failed", detail: `The walk of ${name} is not complete.` };
        return observe(DNS_REGISTRATION, target(name), value);
      });
    },
  });
}
