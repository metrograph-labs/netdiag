/**
 * The probe of the registrations of names in WHOIS (RFC 3912), for the top-level domains with no RDAP server. The
 * WHOIS server of IANA gives the WHOIS server of the registry of a top-level domain. The answer of the registry gives
 * the registered domain, the registrar, the dates and the name servers.
 *
 * The probe sends each query through the port `WhoisQuery`. Thus this module has no socket and no module of Node.
 *
 * The walk of a name is the walk of the RDAP probe. The probe asks for the shortest parent name below the top-level
 * domain first, and then for each longer name. The first name that the registry knows is the registered domain.
 *
 * The answer of WHOIS is free text, and each registry has its own form. The reader knows two common forms. A field
 * can have its value on the same line (`Registrar: Example`), or its values on the next indented lines.
 *
 * @packageDocumentation
 */
import { truncate } from "@mark1russell7/text/length";
import { observe, type Observation } from "../fact.ts";
import { DNS_REGISTRATION, type DomainRegistration } from "../kinds.ts";
import { defineProbe, type Probe } from "../probe.ts";
import { canonicalHost, target, type Target } from "../target.ts";
import { MAX_REGISTRY_TEXT } from "./rdap.ts";
import { zoneName } from "./zone.ts";

/** One query of the WHOIS probe. */
export interface WhoisRequest {
  /** The host of the WHOIS server. The port keeps one pace for each host. */
  readonly host: string;
  /** The text of the query, with no line end. */
  readonly query: string;
  /** What the query asks for, in plain words, for example `the registration of example.edu`. */
  readonly what: string;
}

/**
 * The port of the WHOIS probe. The port sends one query to the TCP port 43 of the host, at the pace of the host.
 * It gives the text of the answer. It throws when the server gives no answer, and when the signal stops the query.
 */
export type WhoisQuery = (request: WhoisRequest, signal: AbortSignal) => Promise<string>;

/** One exchange of the WHOIS probe: a query and its answer. */
export interface WhoisExchange {
  readonly host: string;
  readonly query: string;
  /** The text of the answer. An exchange with no answer has no text. */
  readonly reply?: string | undefined;
  /** The error of an exchange with no answer, or of an answer that is too long. */
  readonly error?: string | undefined;
}

/** The input of the WHOIS probe. */
export interface WhoisInput {
  /** The names to look up, for example the zones with no RDAP server. */
  readonly names: readonly string[];
  /** The hosts of the WHOIS servers that the probe can send names to. The default is `WHOIS_SERVERS`. */
  readonly servers?: readonly string[] | undefined;
}

/** The options of the WHOIS probe. */
export interface WhoisProbeOptions {
  /** The largest length of an answer, in UTF-16 code units. The default is `DEFAULT_WHOIS_REPLY`. */
  readonly maxReply?: number | undefined;
}

/** The raw output of the WHOIS probe: each exchange one time, in order. */
export interface WhoisRaw {
  readonly exchanges: readonly WhoisExchange[];
}

/** The WHOIS server of IANA. It gives the WHOIS server of each top-level domain. */
export const WHOIS_IANA = "whois.iana.org";

/** The TCP port of WHOIS (RFC 3912). */
export const WHOIS_PORT = 43;

/**
 * The default WHOIS servers that the probe can send names to: the registries of top-level domains with no RDAP server.
 * `whois.educause.edu` is the registry of `edu`, and `whois.eu` is the registry of `eu`.
 */
export const WHOIS_SERVERS: readonly string[] = ["whois.educause.edu", "whois.eu"];

/** The registries that are also the only registrar of their domains. Their answers name no registrar. */
export const SOLE_REGISTRARS: Readonly<Record<string, string>> = { "whois.educause.edu": "EDUCAUSE" };

/** The default largest length of an answer of WHOIS, in UTF-16 code units: 64 Ki. */
export const DEFAULT_WHOIS_REPLY = 65_536;

/** The largest number of names in the input of the WHOIS probe. */
export const MAX_WHOIS_NAMES = 64;

/** The id of the WHOIS probe. */
export const WHOIS_PROBE_ID = "whois.registration";

/** The record of a registered domain in an answer of WHOIS. */
export interface WhoisRecord {
  /** The domain of the record, in lower case. */
  readonly domain?: string | undefined;
  readonly registrar?: string | undefined;
  readonly registered?: string | undefined;
  readonly expires?: string | undefined;
  /** The name servers, in lower case, with no final dot, each one time, in order. */
  readonly nameservers: readonly string[];
}

/**
 * The result of the read of an answer of WHOIS.
 *
 * - `absent`: the registry tells that it has no domain with the name.
 * - `record`: the answer has the record of a domain.
 * - `unknown`: the answer has no record and no clear absence, for example a refusal or a limit of the rate.
 */
export type WhoisRead = { readonly kind: "absent" } | { readonly kind: "record"; readonly record: WhoisRecord } | { readonly kind: "unknown" };

/** The next query of the walk of a name, or the fact of the walk when it is complete. */
export type WhoisDecision = { readonly next: WhoisRequest } | { readonly registration: DomainRegistration };

/** The state of a run or of a parse: the exchange of each query. */
export interface WhoisState {
  readonly find: (host: string, query: string) => WhoisExchange | undefined;
  readonly servers: ReadonlySet<string>;
}

const KEY = /^[A-Za-z][A-Za-z /-]*$/u;
const ABSENT = [/\b(?:no match|not found|no entries found|no data found|no object found)\b/iu, /^[ \t]*status:[ \t]*(?:available|free)[ \t]*$/imu];
const DOMAIN_KEYS = ["domain name", "domain"];
const REGISTRAR_KEYS = ["registrar", "registrar name", "sponsoring registrar"];
const REGISTERED_KEYS = ["creation date", "created", "registered", "registered on", "registration date", "domain record activated"];
const EXPIRES_KEYS = ["registry expiry date", "registrar registration expiration date", "expiry date", "expiration date", "expire date", "expires", "domain expires", "paid-till"];
const NAMESERVER_KEYS = ["name server", "name servers", "nameserver", "nameservers", "nserver"];
const HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/u;

/**
 * This function reads one line as a field: the key before the first colon, and the value after it. It removes the
 * spaces at the two ends of each part. A line with no colon, or with a key that is not a word, gives `undefined`.
 * No pattern has two groups that can match the same spaces, so the time is linear in the length of the line.
 */
function whoisLineField(line: string): { readonly key: string; readonly value: string } | undefined {
  const colon = line.indexOf(":");
  if (colon < 0) return undefined;
  const key = line.slice(0, colon).trim();
  return KEY.test(key) ? { key: key.toLowerCase(), value: line.slice(colon + 1).trim() } : undefined;
}

function exchangeKey(host: string, query: string): string {
  return `${host}\n${query}`;
}

function shown(text: string): string {
  return truncate(text, MAX_REGISTRY_TEXT, { unit: "grapheme" });
}

/**
 * This function gives the values of the fields with one of the keys, in order. A field with a value on its line gives
 * that value. A field with no value gives each next line that starts with a space, until a line that does not.
 */
function fieldValues(lines: readonly string[], keys: readonly string[]): string[] {
  const values: string[] = [];
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at] ?? "";
    if (/^[%#]/u.test(line)) continue;
    const field = whoisLineField(line);
    if (field === undefined || !keys.includes(field.key)) continue;
    const value = field.value;
    if (value !== "") {
      values.push(value);
      continue;
    }
    for (let next = at + 1; next < lines.length && /^\s+\S/u.test(lines[next] ?? ""); next += 1) values.push((lines[next] ?? "").trim());
  }
  return values;
}

/** This function gives the name of a registrar from its values: the value of the line `Name:` of a block, or the first value. */
function registrarOf(values: readonly string[]): string | undefined {
  const named = values.map((value) => whoisLineField(value)).map((field) => (field?.key === "name" ? field.value : undefined)).find((value) => value !== undefined && value !== "");
  const first = named ?? values[0];
  return first === undefined || first === "" ? undefined : shown(first);
}

function hostOf(value: string): string | undefined {
  const word = value.split(/\s+/u)[0]?.toLowerCase().replace(/\.$/u, "");
  return word !== undefined && HOST.test(word) ? word : undefined;
}

/** This function gives the WHOIS server of a top-level domain from the answer of IANA: the field `whois` or `refer`, or `undefined`. */
export function whoisServerOf(reply: string): string | undefined {
  const lines = reply.split(/\r?\n/u);
  const value = fieldValues(lines, ["whois"])[0] ?? fieldValues(lines, ["refer"])[0];
  return value === undefined ? undefined : hostOf(value);
}

/**
 * This function reads an answer of a WHOIS server. It is pure. `server` is the host of the server: a registry of
 * `SOLE_REGISTRARS` gives the registrar of a record with no registrar.
 *
 * An answer that tells that the name is not found is `absent`, unless it also has a registrar, a name server or an
 * end date. An answer with a domain field, a registrar, a name server or an end date is a `record`.
 */
export function readWhois(reply: string, server: string): WhoisRead {
  const lines = reply.split(/\r?\n/u);
  const registrar = registrarOf(fieldValues(lines, REGISTRAR_KEYS));
  const nameservers = [...new Set(fieldValues(lines, NAMESERVER_KEYS).flatMap((value) => hostOf(value) ?? []))];
  const expires = fieldValues(lines, EXPIRES_KEYS)[0];
  const evidence = registrar !== undefined || nameservers.length > 0 || expires !== undefined;
  const text = lines.filter((line) => !/^[%#]/u.test(line)).join("\n");
  if (!evidence && ABSENT.some((pattern) => pattern.test(text))) return { kind: "absent" };
  const domain = fieldValues(lines, DOMAIN_KEYS).map(hostOf).find((value) => value !== undefined);
  if (domain === undefined && !evidence) return { kind: "unknown" };
  const registered = fieldValues(lines, REGISTERED_KEYS)[0];
  const sole = SOLE_REGISTRARS[canonicalHost(server)];
  const named = registrar ?? sole;
  return {
    kind: "record",
    record: {
      ...(domain === undefined ? {} : { domain }),
      ...(named === undefined ? {} : { registrar: named }),
      ...(registered === undefined ? {} : { registered: shown(registered) }),
      ...(expires === undefined ? {} : { expires: shown(expires) }),
      nameservers,
    },
  };
}

function namesOf(input: WhoisInput): string[] {
  if (input.names.length > MAX_WHOIS_NAMES) throw new RangeError(`The input has ${input.names.length} names. The probe looks up ${MAX_WHOIS_NAMES} names or fewer.`);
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

function serversOf(input: WhoisInput): ReadonlySet<string> {
  return new Set((input.servers ?? WHOIS_SERVERS).map(canonicalHost));
}

/**
 * This function gives the next query of the walk of a name, or the fact of the walk. It is pure: the probe uses it
 * before each query, and the parse of the raw output uses it again with all the exchanges.
 */
export function decideWhois(name: string, state: WhoisState): WhoisDecision {
  const done = (value: Omit<DomainRegistration, "name">): WhoisDecision => ({ registration: { name, ...value } });
  const labels = name.split(".");
  const tld = labels.at(-1) ?? name;
  const iana = state.find(WHOIS_IANA, tld);
  if (iana === undefined) return { next: { host: WHOIS_IANA, query: tld, what: `the WHOIS server of the top-level domain ${tld}` } };
  if (iana.reply === undefined) return done({ outcome: "failed", detail: `${WHOIS_IANA} gave no answer for the top-level domain ${tld}: ${iana.error ?? "no text"}` });
  const server = whoisServerOf(iana.reply);
  if (server === undefined) return done({ outcome: "unlisted", detail: `IANA gives no WHOIS server for the top-level domain ${tld}.` });
  if (!state.servers.has(server)) return done({ outcome: "unlisted", detail: `The WHOIS server ${server} of the top-level domain ${tld} is not in the permitted servers.` });
  if (labels.length < 2) return done({ outcome: "failed", detail: `${name} is a top-level domain, not a registered domain.` });
  for (let count = 2; count <= labels.length; count += 1) {
    const query = labels.slice(-count).join(".");
    const exchange = state.find(server, query);
    if (exchange === undefined) return { next: { host: server, query, what: `the registration of ${query}` } };
    if (exchange.reply === undefined) return done({ outcome: "failed", registry: server, detail: exchange.error ?? `${server} gave no answer.` });
    const read = readWhois(exchange.reply, server);
    if (read.kind === "absent") continue;
    if (read.kind === "unknown") return done({ outcome: "failed", registry: server, detail: `${server} gave an answer with no record of a domain for ${query}.` });
    const { domain, nameservers, ...rest } = read.record;
    return done({ outcome: "found", domain: domain ?? query, registry: server, ...rest, ...(nameservers.length === 0 ? {} : { nameservers }) });
  }
  return done({ outcome: "unregistered", registry: server });
}

function messageOf(thrown: unknown): string {
  return thrown instanceof Error ? thrown.message : String(thrown);
}

/**
 * This function sends one query through the port, and gives the exchange. A query with no answer, or an answer that is
 * longer than `maxReply`, gives an exchange with an error. The function throws only when the signal stops the query.
 */
export async function whoisExchange(query: WhoisQuery, maxReply: number, request: WhoisRequest, signal: AbortSignal): Promise<WhoisExchange> {
  let reply: string;
  try {
    reply = await query(request, signal);
  } catch (thrown) {
    if (signal.aborted) throw thrown;
    return { host: request.host, query: request.query, error: messageOf(thrown) };
  }
  if (reply.length > maxReply) return { host: request.host, query: request.query, error: `The answer has ${reply.length} code units, more than the limit of ${maxReply}.` };
  return { host: request.host, query: request.query, reply };
}

/**
 * This function makes the WHOIS probe of the registrations. The probe is active: its peers are the WHOIS server of
 * IANA and each permitted server. The lookups send the names to the servers, so the user names them in the scope.
 *
 * - The probe asks IANA one time for each top-level domain, and sends each different query one time.
 * - The probe sends each query after the answer to the query before it. The port keeps the pace of each server.
 * - The terms of many servers forbid a bulk harvest. The probe sends only the queries of the walk of each name.
 */
export function whoisProbe(query: WhoisQuery, options: WhoisProbeOptions = {}): Probe<WhoisInput, WhoisRaw> {
  const maxReply = options.maxReply ?? DEFAULT_WHOIS_REPLY;
  if (!Number.isInteger(maxReply) || maxReply < 1) throw new RangeError("The largest length of an answer is not a positive integer.");
  return defineProbe<WhoisInput, WhoisRaw>({
    id: WHOIS_PROBE_ID,
    version: "1",
    summary: "The registered domain of each name, its registry, its registrar and the end of its registration, from a lookup in WHOIS.",
    layer: "dns",
    mode: "active",
    kinds: [DNS_REGISTRATION],
    peers(input): readonly Target[] {
      namesOf(input);
      return [target(WHOIS_IANA, WHOIS_PORT), ...[...serversOf(input)].map((host) => target(host, WHOIS_PORT))];
    },
    available: () => Promise.resolve({ available: true }),
    async run(input, context): Promise<WhoisRaw> {
      const exchanges = new Map<string, WhoisExchange>();
      const state: WhoisState = { find: (host, text) => exchanges.get(exchangeKey(host, text)), servers: serversOf(input) };
      for (const name of namesOf(input)) {
        for (let decision = decideWhois(name, state); "next" in decision; decision = decideWhois(name, state)) {
          const request = decision.next;
          exchanges.set(exchangeKey(request.host, request.query), await whoisExchange(query, maxReply, request, context.signal));
        }
      }
      return { exchanges: [...exchanges.values()] };
    },
    parse(raw, input): readonly Observation[] {
      const exchanges = new Map(raw.exchanges.map((exchange) => [exchangeKey(exchange.host, exchange.query), exchange]));
      const state: WhoisState = { find: (host, text) => exchanges.get(exchangeKey(host, text)), servers: serversOf(input) };
      return namesOf(input).map((name) => {
        const decision = decideWhois(name, state);
        const value: DomainRegistration = "registration" in decision ? decision.registration : { name, outcome: "failed", detail: `The walk of ${name} is not complete.` };
        return observe(DNS_REGISTRATION, target(name), value);
      });
    },
  });
}
