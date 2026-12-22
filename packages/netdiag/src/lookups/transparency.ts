/**
 * The probe of the logs of Certificate Transparency (RFC 6962). It asks a search service of the logs for the
 * certificates of each name that did not expire. An authority that browsers trust puts each certificate in the logs.
 *
 * A name in the logs with a private root at the check is a sign of an interception. A site with a
 * private authority usually has no certificate in the logs.
 *
 * The probe sends each request through the port `RdapGet`, as the probe of the registrations. Thus this module has no
 * HTTP client and no module of Node.
 *
 * @packageDocumentation
 */
import { err, ok, type Result } from "@mark1russell7/optional";
import { isRecord, observe, type Observation } from "../fact.ts";
import { TLS_TRANSPARENCY, type NameTransparency } from "../kinds.ts";
import { defineProbe, type Probe } from "../probe.ts";
import { target, type Target } from "../target.ts";
import { rdapExchange, type RdapExchange, type RdapGet } from "./exchange.ts";
import { zoneName } from "./zone.ts";

/** The input of the probe of the logs. */
export interface TransparencyInput {
  /** The names to look up, for example the server name of a TLS handshake. */
  readonly names: readonly string[];
}

/** The options of the probe of the logs. */
export interface TransparencyProbeOptions {
  /** The largest length of a body, in UTF-16 code units. The default is `DEFAULT_TRANSPARENCY_BODY`. */
  readonly maxBody?: number | undefined;
}

/** The raw output of the probe of the logs: each exchange one time, in order. */
export interface TransparencyRaw {
  readonly exchanges: readonly RdapExchange[];
}

/** The certificates of a name in one answer of the search service. */
export interface LoggedCertificates {
  /** The number of the certificates. */
  readonly count: number;
  /** The names of the issuers, each one time, in order. */
  readonly issuers: readonly string[];
  /** The last start of the validity of a certificate, as the service gives it. */
  readonly newest?: string | undefined;
}

/** The host of the search service of the logs: crt.sh, which Sectigo operates. */
export const TRANSPARENCY_HOST = "crt.sh";

/** The id of the probe of the logs. */
export const TRANSPARENCY_PROBE_ID = "ct.search";

/** The largest number of names in the input of the probe of the logs. */
export const MAX_TRANSPARENCY_NAMES = 8;

/** The default largest length of a body, in UTF-16 code units: 4 Mi. A name with many certificates has a long answer. */
export const DEFAULT_TRANSPARENCY_BODY = 4_194_304;

/** The largest number of issuers in a fact. */
export const MAX_LOGGED_ISSUERS = 8;

/** This function gives the request for the certificates of one identity of a certificate that did not expire. */
export function transparencyQuery(identity: string): URL {
  const url = new URL(`https://${TRANSPARENCY_HOST}/`);
  url.searchParams.set("q", identity);
  url.searchParams.set("output", "json");
  url.searchParams.set("exclude", "expired");
  url.searchParams.set("deduplicate", "Y");
  return url;
}

/**
 * This function gives the identities of the certificates that are valid for a name: the name, then the wildcard of its
 * parent. The parent of a name with two labels is a top-level domain, so such a name has no wildcard.
 */
export function identitiesOf(name: string): readonly string[] {
  const labels = name.split(".");
  return labels.length < 3 ? [name] : [name, `*.${labels.slice(1).join(".")}`];
}

/**
 * This function reads an answer of the search service. It counts only the certificates that have the identity, because
 * the service also finds the identity in other fields.
 */
export function readTransparency(body: string, identity: string): Result<LoggedCertificates, string> {
  let rows: unknown;
  try {
    rows = JSON.parse(body);
  } catch {
    return err(`The answer of ${TRANSPARENCY_HOST} is not JSON.`);
  }
  if (!Array.isArray(rows)) return err(`The answer of ${TRANSPARENCY_HOST} is not a list of certificates.`);
  const issuers = new Set<string>();
  let count = 0;
  let newest: string | undefined;
  for (const row of rows as readonly unknown[]) {
    if (!isRecord(row)) return err(`The answer of ${TRANSPARENCY_HOST} has an entry that is not a certificate.`);
    const names = [row["common_name"], ...(typeof row["name_value"] === "string" ? row["name_value"].split("\n") : [])];
    if (!names.some((each) => typeof each === "string" && each.trim().toLowerCase() === identity)) continue;
    count += 1;
    const issuer = row["issuer_name"];
    if (typeof issuer === "string" && issuer !== "") issuers.add(issuer);
    const start = row["not_before"];
    if (typeof start === "string" && start !== "" && (newest === undefined || start > newest)) newest = start;
  }
  return ok({ count, issuers: [...issuers].toSorted().slice(0, MAX_LOGGED_ISSUERS), ...(newest === undefined ? {} : { newest }) });
}

function namesOf(input: TransparencyInput): string[] {
  if (input.names.length > MAX_TRANSPARENCY_NAMES) throw new RangeError(`The input has ${input.names.length} names. The probe looks up ${MAX_TRANSPARENCY_NAMES} names or fewer.`);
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

/** The next request of the lookup of a name, or the fact of the lookup when it is complete. */
export type TransparencyDecision = { readonly next: URL } | { readonly transparency: NameTransparency };

/**
 * This function gives the next request of the lookup of a name, or its fact. It is pure: the probe uses it before each
 * request, and the parse of the raw output uses it again.
 *
 * The outcome is `none` only when the service gave an answer with no certificate for each identity of the name.
 */
export function decideTransparency(name: string, find: (url: string) => RdapExchange | undefined): TransparencyDecision {
  const service = TRANSPARENCY_HOST;
  const failed = (detail: string): TransparencyDecision => ({ transparency: { name, service, outcome: "failed", detail } });
  for (const identity of identitiesOf(name)) {
    const url = transparencyQuery(identity);
    const exchange = find(url.href);
    if (exchange === undefined) return { next: url };
    if (exchange.error !== undefined) return failed(exchange.error);
    if (exchange.status !== 200 || exchange.body === undefined) return failed(`${service} gave the status ${exchange.status ?? 0}.`);
    const read = readTransparency(exchange.body, identity);
    if (read.tag === "err") return failed(read.error);
    if (read.value.count > 0) return { transparency: { name, service, outcome: "found", identity, ...read.value } };
  }
  return { transparency: { name, service, outcome: "none" } };
}

/**
 * This function makes the probe of the logs. The probe is active: its peer is the search service. A lookup sends the name
 * to that service, so the user permits it in the scope.
 *
 * - The probe asks for the name first. It asks for the wildcard of the parent only when the name has no certificate.
 * - The probe sends each different request one time, and follows no redirect.
 */
export function transparencyProbe(get: RdapGet, options: TransparencyProbeOptions = {}): Probe<TransparencyInput, TransparencyRaw> {
  const maxBody = options.maxBody ?? DEFAULT_TRANSPARENCY_BODY;
  if (!Number.isInteger(maxBody) || maxBody < 1) throw new RangeError("The largest length of a body is not a positive integer.");
  return defineProbe<TransparencyInput, TransparencyRaw>({
    id: TRANSPARENCY_PROBE_ID,
    version: "1",
    summary: "The certificates of each name in the logs of Certificate Transparency, from a search service of the logs.",
    layer: "tls",
    mode: "active",
    kinds: [TLS_TRANSPARENCY],
    peers(input): readonly Target[] {
      namesOf(input);
      return [target(TRANSPARENCY_HOST, 443)];
    },
    available: () => Promise.resolve({ available: true }),
    async run(input, context): Promise<TransparencyRaw> {
      const exchanges = new Map<string, RdapExchange>();
      const find = (url: string): RdapExchange | undefined => exchanges.get(url);
      for (const name of namesOf(input)) {
        for (let decision = decideTransparency(name, find); "next" in decision; decision = decideTransparency(name, find)) {
          const url = decision.next;
          exchanges.set(url.href, await rdapExchange(get, maxBody, url, { accept: "application/json" }, `the certificates of ${url.searchParams.get("q") ?? name}`, context.signal));
        }
      }
      return { exchanges: [...exchanges.values()] };
    },
    parse(raw, input): readonly Observation[] {
      const exchanges = new Map(raw.exchanges.map((exchange) => [exchange.url, exchange]));
      return namesOf(input).map((name) => {
        const decision = decideTransparency(name, (url) => exchanges.get(url));
        const value: NameTransparency =
          "transparency" in decision ? decision.transparency : { name, service: TRANSPARENCY_HOST, outcome: "failed", detail: `The lookup of ${name} is not complete.` };
        return observe(TLS_TRANSPARENCY, target(name), value);
      });
    },
  });
}
