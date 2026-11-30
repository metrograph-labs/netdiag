/**
 * The exchanges of the RDAP probes: the port of a GET request, the record of one request and its answer. The module
 * also has the rules of a redirect. The probe of the owners and the probe of the registrations use them.
 *
 * @packageDocumentation
 */
import { canonicalHost } from "../target.ts";

/** One GET request of an RDAP probe. */
export interface RdapRequest {
  /** The host of the URL. The port keeps one pace for each host. */
  readonly host: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  /** What the request asks for, in plain words, for example `the network of 192.0.2.1`. */
  readonly what: string;
}

/** The answer of a registry to one request. The names of the headers are in lower case. */
export interface RdapReply {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/**
 * The port of the RDAP probes. The port sends one GET request at the pace of its host, and gives the answer.
 *
 * - The port does not follow a redirect. A probe follows a redirect only to a permitted registry.
 * - The port gives each status. It throws when the registry gives no answer, and when the signal stops the request.
 */
export type RdapGet = (request: RdapRequest, signal: AbortSignal) => Promise<RdapReply>;

/** One exchange of an RDAP probe: a request and its answer. */
export interface RdapExchange {
  readonly url: string;
  /** The status of the answer. An exchange with no answer has no status. */
  readonly status?: number | undefined;
  /** The header `location` of a redirect. */
  readonly location?: string | undefined;
  /** The body of an answer with the status 200. */
  readonly body?: string | undefined;
  /** The error of an exchange with no answer, or of a body that is too long. */
  readonly error?: string | undefined;
}

/** The default largest number of redirects for one lookup. */
export const DEFAULT_OWNER_REDIRECTS = 2;

/** The default largest length of a body of RDAP, in UTF-16 code units: 512 Ki. */
export const DEFAULT_RDAP_BODY = 524_288;

/** The status codes of a redirect. */
export const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/** The headers of a query of RDAP. */
export const RDAP_HEADERS: Readonly<Record<string, string>> = { accept: "application/rdap+json, application/json" };

/** The limits of an RDAP probe, after their check. */
export interface RdapLimits {
  readonly maxRedirects: number;
  readonly maxBody: number;
}

/** This function checks the limits of an RDAP probe, and gives the default of each limit that is not set. */
export function rdapLimits(options: { readonly maxRedirects?: number | undefined; readonly maxBody?: number | undefined }): RdapLimits {
  const maxRedirects = options.maxRedirects ?? DEFAULT_OWNER_REDIRECTS;
  const maxBody = options.maxBody ?? DEFAULT_RDAP_BODY;
  if (!Number.isInteger(maxRedirects) || maxRedirects < 0) throw new RangeError("The largest number of redirects is not an integer of 0 or more.");
  if (!Number.isInteger(maxBody) || maxBody < 1) throw new RangeError("The largest length of a body is not a positive integer.");
  return { maxRedirects, maxBody };
}

/** This function tells if a URL is a URL of a permitted registry with the scheme `https`. */
export function permitted(url: URL, registries: ReadonlySet<string>): boolean {
  return url.protocol === "https:" && registries.has(canonicalHost(url.hostname));
}

function header(reply: RdapReply, name: string): string | undefined {
  return reply.headers[name] ?? Object.entries(reply.headers).find(([key]) => key.toLowerCase() === name)?.[1];
}

/** This function gives the next URL of a redirect to a permitted registry, or `undefined` when the exchange is not such a redirect. */
export function redirectOf(exchange: RdapExchange, registries: ReadonlySet<string>): URL | undefined {
  if (exchange.status === undefined || !REDIRECTS.has(exchange.status) || exchange.location === undefined) return undefined;
  if (!URL.canParse(exchange.location, exchange.url)) return undefined;
  const next = new URL(exchange.location, exchange.url);
  return permitted(next, registries) ? next : undefined;
}

function messageOf(thrown: unknown): string {
  return thrown instanceof Error ? thrown.message : String(thrown);
}

/**
 * This function sends one request through the port, and gives the exchange. An answer with no reply, or a body that
 * is longer than `maxBody`, gives an exchange with an error. The function throws only when the signal stops the request.
 */
export async function rdapExchange(get: RdapGet, maxBody: number, url: URL, headers: Readonly<Record<string, string>>, what: string, signal: AbortSignal): Promise<RdapExchange> {
  let reply: RdapReply;
  try {
    reply = await get({ host: url.hostname, url: url.href, headers, what }, signal);
  } catch (thrown) {
    if (signal.aborted) throw thrown;
    return { url: url.href, error: messageOf(thrown) };
  }
  const location = header(reply, "location");
  if (reply.status !== 200) return { url: url.href, status: reply.status, location };
  if (reply.body.length > maxBody) return { url: url.href, status: reply.status, error: `The body has ${reply.body.length} code units, more than the limit of ${maxBody}.` };
  return { url: url.href, status: reply.status, body: reply.body };
}
