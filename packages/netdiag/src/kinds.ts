import { defineFactKind, isPort, isRecord, isText, type FactKind } from "./fact.ts";
import { LAYERS, type Layer } from "./layer.ts";

// The fact kinds of the native probes. This module imports no `node:` module, so a browser can read a record of facts.

function isDuration(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isTries(value: unknown): value is number {
  return isCount(value) && value >= 1;
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

function optional(value: unknown, check: (value: unknown) => boolean): boolean {
  return value === undefined || check(value);
}

function isTextList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every(isText);
}

/** The outcomes of a DNS query. `nodata` tells that the name exists, but it has no record of the type. */
export const DNS_OUTCOMES = ["ok", "nodata", "nxdomain", "servfail", "refused", "timeout", "unreachable", "error"] as const;
export type DnsOutcome = (typeof DNS_OUTCOMES)[number];

/** The record types of a DNS query for addresses. */
export const RECORD_TYPES = ["A", "AAAA"] as const;
export type RecordType = (typeof RECORD_TYPES)[number];

/** The answer of a DNS resolver to one query. */
export interface DnsAnswer {
  readonly name: string;
  readonly record: RecordType;
  /** The resolver, as `address:port`. */
  readonly resolver: string;
  readonly outcome: DnsOutcome;
  readonly addresses: readonly string[];
  /** The lowest TTL of the records, in seconds. */
  readonly ttl?: number | undefined;
  /** The time from the query to the answer or to the failure, in milliseconds. */
  readonly ms: number;
  /** The error code of the platform for a failure, for example `ENOTFOUND`. */
  readonly code?: string | undefined;
  /** The most tries of the query. Only a loss starts a new try, so a timeout comes after each try. */
  readonly tries?: number | undefined;
}

/** The fact kind `dns.answer`. */
export const DNS_ANSWER: FactKind<DnsAnswer> = defineFactKind<DnsAnswer>({
  kind: "dns.answer",
  layer: "dns",
  summary: "The answer of a DNS resolver to one query for the addresses of a name.",
  check: (value): value is DnsAnswer =>
    isRecord(value) &&
    isText(value["name"]) &&
    isOneOf(RECORD_TYPES, value["record"]) &&
    isText(value["resolver"]) &&
    isOneOf(DNS_OUTCOMES, value["outcome"]) &&
    isTextList(value["addresses"]) &&
    (value["outcome"] !== "ok" || value["addresses"].length > 0) &&
    optional(value["ttl"], isDuration) &&
    isDuration(value["ms"]) &&
    optional(value["code"], isText) &&
    optional(value["tries"], isTries),
});

/** The outcomes of a TCP connect. */
export const CONNECT_OUTCOMES = ["connected", "refused", "timeout", "unreachable", "reset", "error"] as const;
export type ConnectOutcome = (typeof CONNECT_OUTCOMES)[number];

/** The outcome of one TCP connect. */
export interface TcpConnect {
  readonly address: string;
  readonly port: number;
  readonly family: 4 | 6;
  readonly outcome: ConnectOutcome;
  /** The time from the start of the connect to the connection or to the failure, in milliseconds. */
  readonly ms: number;
  readonly code?: string | undefined;
}

/** The fact kind `tcp.connect`. */
export const TCP_CONNECT: FactKind<TcpConnect> = defineFactKind<TcpConnect>({
  kind: "tcp.connect",
  layer: "tcp",
  summary: "The outcome and the time of one TCP connect to an address and a port.",
  check: (value): value is TcpConnect =>
    isRecord(value) &&
    isText(value["address"]) &&
    isPort(value["port"]) &&
    (value["family"] === 4 || value["family"] === 6) &&
    isOneOf(CONNECT_OUTCOMES, value["outcome"]) &&
    isDuration(value["ms"]) &&
    optional(value["code"], isText),
});

/**
 * The outcomes of a TLS handshake.
 *
 * - `cert-error`: the handshake ended, but the certificate is not valid for the name.
 * - `alert`: the client and the server stopped the handshake, for example because they have no version in common.
 * - `not-tls`: the server does not speak TLS on the port.
 * - `closed`: the server closed the connection before the end of the handshake.
 */
export const HANDSHAKE_OUTCOMES = ["ok", "cert-error", "alert", "not-tls", "timeout", "reset", "closed", "error"] as const;
export type HandshakeOutcome = (typeof HANDSHAKE_OUTCOMES)[number];

/** The roots of trust that a certificate chain ends at: a public root, a root of the computer or the user, or none. */
export const TRUSTS = ["public", "private", "none"] as const;
export type Trust = (typeof TRUSTS)[number];

/** The problems of a certificate. */
export const CERT_PROBLEMS = ["expired", "not-yet-valid", "name", "untrusted", "revoked", "other"] as const;
export type CertProblem = (typeof CERT_PROBLEMS)[number];

/** The certificate of a server. */
export interface TlsCertificate {
  readonly subject: string;
  readonly issuer: string;
  /** The organization (O) of the issuer of the certificate, for example `Let's Encrypt`. */
  readonly issuerOrganization?: string | undefined;
  /** The DNS names and the IP addresses of the certificate. */
  readonly names: readonly string[];
  /** The start of the validity, as an ISO 8601 time. */
  readonly validFrom: string;
  /** The end of the validity, as an ISO 8601 time. */
  readonly validTo: string;
  readonly fingerprint256: string;
  readonly selfSigned: boolean;
  /** The number of certificates from the certificate of the server to the root, with both. */
  readonly chain: number;
  /** The root that the chain ends at. A failed check of the certificate does not change it. */
  readonly trust: Trust;
  /**
   * The SHA-256 fingerprint of the last certificate of the chain: the root of the store, or the top certificate that the
   * server sent. A new issuing authority of the same root does not change it.
   */
  readonly root?: string | undefined;
  /**
   * The organization (O) of the subject of the last certificate of the chain. It names the authority that owns the root,
   * also when the issuing authority changes.
   */
  readonly rootOrganization?: string | undefined;
  readonly problem?: CertProblem | undefined;
}

/** The outcome of one TLS handshake. */
export interface TlsHandshake {
  readonly address: string;
  readonly port: number;
  readonly servername?: string | undefined;
  readonly outcome: HandshakeOutcome;
  /** The time from the TCP connection to the end of the handshake or to the failure, in milliseconds. */
  readonly ms: number;
  /** The TLS version, for example `TLSv1.3`. */
  readonly protocol?: string | undefined;
  readonly cipher?: string | undefined;
  /** The application protocol that the server chose with ALPN, for example `http/1.1`. */
  readonly alpn?: string | undefined;
  readonly code?: string | undefined;
  readonly certificate?: TlsCertificate | undefined;
}

function isCertificate(value: unknown): value is TlsCertificate {
  return (
    isRecord(value) &&
    typeof value["subject"] === "string" &&
    typeof value["issuer"] === "string" &&
    isTextList(value["names"]) &&
    isText(value["validFrom"]) &&
    isText(value["validTo"]) &&
    isText(value["fingerprint256"]) &&
    typeof value["selfSigned"] === "boolean" &&
    typeof value["chain"] === "number" &&
    Number.isInteger(value["chain"]) &&
    value["chain"] >= 1 &&
    isOneOf(TRUSTS, value["trust"]) &&
    optional(value["issuerOrganization"], isText) &&
    optional(value["root"], isText) &&
    optional(value["rootOrganization"], isText) &&
    optional(value["problem"], (problem) => isOneOf(CERT_PROBLEMS, problem))
  );
}

/** The fact kind `tls.handshake`. */
export const TLS_HANDSHAKE: FactKind<TlsHandshake> = defineFactKind<TlsHandshake>({
  kind: "tls.handshake",
  layer: "tls",
  summary: "The outcome and the time of one TLS handshake, and the certificate of the server.",
  check: (value): value is TlsHandshake =>
    isRecord(value) &&
    isText(value["address"]) &&
    isPort(value["port"]) &&
    optional(value["servername"], isText) &&
    isOneOf(HANDSHAKE_OUTCOMES, value["outcome"]) &&
    isDuration(value["ms"]) &&
    optional(value["protocol"], isText) &&
    optional(value["cipher"], isText) &&
    optional(value["alpn"], isText) &&
    optional(value["code"], isText) &&
    optional(value["certificate"], isCertificate),
});

/** The value of a baseline fact: the values of one key of the facts of a host in its good checks. */
export interface Baseline {
  /** The feature that compares the key with the history, for example `tls.root`. A key of `HISTORY_KEYS` names it. */
  readonly feature: string;
  /**
   * The keyed hashes of the values of the key in the good checks of the host. A host behind a content delivery network
   * can have more than one.
   */
  readonly values: readonly string[];
  /** The time of the last good check, as an ISO 8601 time. */
  readonly checked: string;
  /** The id of the key of the hashes. */
  readonly key: string;
}

/**
 * The fact kinds of the baselines, one for each layer, for example `tls.baseline`. The subject of a baseline fact is the
 * host of the visit, a DNS name or an IP address. The history probe gives these facts from the history of the caller.
 */
export const BASELINE_KINDS: Readonly<Record<Layer, FactKind<Baseline>>> = Object.fromEntries(
  LAYERS.map((layer) => [
    layer,
    defineFactKind<Baseline>({
      kind: `${layer}.baseline`,
      layer,
      summary: `The values of a key of the ${layer} facts of a host in its good checks, from the history of the caller.`,
      check: (value): value is Baseline => isRecord(value) && isText(value["feature"]) && isTextList(value["values"]) && value["values"].length > 0 && isText(value["checked"]) && isText(value["key"]),
    }),
  ]),
) as Record<Layer, FactKind<Baseline>>;

/**
 * The outcomes of an HTTP request.
 *
 * - `response`: the server sent a response. Its status can be an error.
 * - `protocol`: the server sent bytes that are not HTTP.
 * - `closed`: the server closed the connection before the response.
 */
export const HTTP_OUTCOMES = ["response", "protocol", "timeout", "reset", "closed", "error"] as const;
export type HttpOutcome = (typeof HTTP_OUTCOMES)[number];

/** The outcome of one HTTP request. */
export interface HttpResponse {
  readonly address: string;
  readonly port: number;
  readonly scheme: "http" | "https";
  readonly method: "GET" | "HEAD";
  /** The value of the `Host` field of the request. */
  readonly host: string;
  readonly path: string;
  readonly outcome: HttpOutcome;
  readonly status?: number | undefined;
  /** The HTTP version of the response, for example `1.1`. */
  readonly version?: string | undefined;
  /** Some fields of the response head, with lower-case names: `server`, `via`, `location` and others. */
  readonly fields: Readonly<Record<string, string>>;
  /** The value `true` tells that the response sets a cookie. The fact does not keep the cookie. */
  readonly setsCookie?: boolean | undefined;
  /** The bytes of the body that the probe read. */
  readonly bytes: number;
  /** The probe stopped the read of the body at its limit. */
  readonly truncated: boolean;
  /** The time from the request to the head of the response, in milliseconds. */
  readonly ttfbMs?: number | undefined;
  /**
   * The clock of the server less the wall clock of this computer at the head of the response, in milliseconds. It comes from
   * the field `date`, which has a step of one second, and from `age` for a response of a cache. It includes the time of the way back.
   */
  readonly clockOffsetMs?: number | undefined;
  /** The time from the request to the end of the response or to the failure, in milliseconds. */
  readonly ms: number;
  readonly code?: string | undefined;
}

/** The fact kind `http.response`. */
export const HTTP_RESPONSE: FactKind<HttpResponse> = defineFactKind<HttpResponse>({
  kind: "http.response",
  layer: "http",
  summary: "The outcome and the times of one HTTP request: the status, some fields of the head and the time to the first byte.",
  check: (value): value is HttpResponse =>
    isRecord(value) &&
    isText(value["address"]) &&
    isPort(value["port"]) &&
    (value["scheme"] === "http" || value["scheme"] === "https") &&
    (value["method"] === "GET" || value["method"] === "HEAD") &&
    isText(value["host"]) &&
    isText(value["path"]) &&
    isOneOf(HTTP_OUTCOMES, value["outcome"]) &&
    (value["outcome"] !== "response" || (typeof value["status"] === "number" && Number.isInteger(value["status"]))) &&
    optional(value["status"], (status) => typeof status === "number" && status >= 100 && status <= 999) &&
    optional(value["version"], isText) &&
    isRecord(value["fields"]) &&
    Object.values(value["fields"]).every((field) => typeof field === "string") &&
    optional(value["setsCookie"], (set) => typeof set === "boolean") &&
    typeof value["bytes"] === "number" &&
    Number.isInteger(value["bytes"]) &&
    value["bytes"] >= 0 &&
    typeof value["truncated"] === "boolean" &&
    optional(value["ttfbMs"], isDuration) &&
    optional(value["clockOffsetMs"], (offset) => typeof offset === "number" && Number.isFinite(offset)) &&
    isDuration(value["ms"]) &&
    optional(value["code"], isText),
});

/**
 * The states of the link of this computer.
 *
 * - `up`: an interface that is up has the gateway in its network. With no gateway, an interface other than loopback is up.
 * - `down`: no interface that is up has the gateway in its network. With no gateway, only loopback is up.
 */
export const LINK_STATES = ["up", "down"] as const;
export type LinkStateValue = (typeof LINK_STATES)[number];

/** An interface that is up, with its addresses as CIDR ranges, for example `192.168.1.20/24`. */
export interface LinkInterface {
  /** The name of the interface. */
  readonly name: string;
  /** The addresses of the interface, as CIDR ranges. */
  readonly addresses: readonly string[];
}

/** The state of the link of this computer, to its gateway when the probe knows the gateway. */
export interface LinkState {
  /** The state of the link: `up` or `down`. */
  readonly state: LinkStateValue;
  /** The interfaces that are up and are not loopback. */
  readonly interfaces: readonly LinkInterface[];
  /** The gateway of the state. */
  readonly gateway?: string | undefined;
  /** The interface that has the gateway in its network. Only the state `up` with a gateway has it. */
  readonly via?: string | undefined;
}

function isLinkInterface(value: unknown): value is LinkInterface {
  return isRecord(value) && isText(value["name"]) && isTextList(value["addresses"]);
}

/** The fact kind `link.state`. */
export const LINK_STATE: FactKind<LinkState> = defineFactKind<LinkState>({
  kind: "link.state",
  layer: "link",
  summary: "The state of the link of this computer: an interface that is up, and the interface of the network of the gateway.",
  check: (value): value is LinkState =>
    isRecord(value) &&
    isOneOf(LINK_STATES, value["state"]) &&
    Array.isArray(value["interfaces"]) &&
    value["interfaces"].every(isLinkInterface) &&
    optional(value["gateway"], isText) &&
    optional(value["via"], isText) &&
    (value["gateway"] === undefined
      ? value["via"] === undefined && (value["state"] === "up") === value["interfaces"].length > 0
      : (value["state"] === "up") === (value["via"] !== undefined)),
});

/** The fact kinds of the native probes. */
export const NATIVE_KINDS: readonly FactKind<unknown>[] = [DNS_ANSWER, TCP_CONNECT, TLS_HANDSHAKE, HTTP_RESPONSE, LINK_STATE];

/**
 * The outcomes of the ICMP echo requests to one address.
 *
 * - `reply`: one or more echo replies came back.
 * - `none`: no reply came back in the time limit.
 * - `unreachable`: no echo reply came back, and a router or this computer told that the address is unreachable.
 * - `error`: the tool did not start, or netdiag cannot read its output.
 */
export const ECHO_OUTCOMES = ["reply", "none", "unreachable", "error"] as const;
export type EchoOutcome = (typeof ECHO_OUTCOMES)[number];

/** The result of the ICMP echo requests to one address. */
export interface IcmpEcho {
  /** The IP address of the target. */
  readonly address: string;
  /** The outcome: `reply`, `none`, `unreachable` or `error`. */
  readonly outcome: EchoOutcome;
  /** The number of echo requests that the tool sent. */
  readonly sent: number;
  /** The number of echo replies. A message of an unreachable address is not a reply. */
  readonly received: number;
  /** The round-trip time of each reply, in milliseconds. */
  readonly rttMs: readonly number[];
  /** The TTL (IPv4) or the hop limit (IPv6) of the first reply. */
  readonly ttl?: number | undefined;
  /** The router that told that the address is unreachable. */
  readonly from?: string | undefined;
  /** The text of the tool for the outcomes `unreachable` and `error`. */
  readonly detail?: string | undefined;
}

/** The fact kind `icmp.echo`. */
export const ICMP_ECHO: FactKind<IcmpEcho> = defineFactKind<IcmpEcho>({
  kind: "icmp.echo",
  layer: "ip",
  summary: "The replies to the ICMP echo requests to one address, their round-trip times and the messages of an unreachable address.",
  check: (value): value is IcmpEcho =>
    isRecord(value) &&
    isText(value["address"]) &&
    isOneOf(ECHO_OUTCOMES, value["outcome"]) &&
    isCount(value["sent"]) &&
    isCount(value["received"]) &&
    value["received"] <= value["sent"] &&
    Array.isArray(value["rttMs"]) &&
    value["rttMs"].every(isDuration) &&
    value["rttMs"].length <= value["received"] &&
    (value["outcome"] === "reply") === value["received"] > 0 &&
    optional(value["ttl"], isCount) &&
    optional(value["from"], isText) &&
    optional(value["detail"], isText),
});

/**
 * The outcomes of a trace of the path to an address.
 *
 * - `reached`: the address answered at the last hop.
 * - `stopped`: the last hop is not the address, and no router told that the address is unreachable.
 * - `unreachable`: a router or this computer told that the address is unreachable.
 * - `error`: the tool failed, or netdiag cannot read its output.
 */
export const TRACE_OUTCOMES = ["reached", "stopped", "unreachable", "error"] as const;
export type TraceOutcome = (typeof TRACE_OUTCOMES)[number];

/** One hop of a trace: the answers to the probes with one TTL. */
export interface TraceHop {
  /** The TTL (IPv4) or the hop limit (IPv6) of the probes, from 1. */
  readonly ttl: number;
  /** The addresses that answered, in the order of their first answer. */
  readonly addresses: readonly string[];
  /** The number of probes that the tool sent with this TTL. */
  readonly sent: number;
  /** The number of answers. */
  readonly received: number;
  /** The round-trip time of each answer that has a time, in milliseconds. */
  readonly rttMs: readonly number[];
  /** The message of an unreachable address at this hop, for example `host unreachable (!H)`. */
  readonly unreachable?: string | undefined;
}

/** The trace of the path to one address: the hops of the tool `traceroute`, or `tracert` on Windows. */
export interface PathTrace {
  /** The IP address of the target. */
  readonly address: string;
  /** The outcome: `reached`, `stopped`, `unreachable` or `error`. */
  readonly outcome: TraceOutcome;
  /** The largest TTL of the probes. */
  readonly maxHops: number;
  /** The hops in the order of their TTL. An `error` keeps the hops before the failure. */
  readonly hops: readonly TraceHop[];
  /** The text of the tool for the outcomes `unreachable` and `error`. */
  readonly detail?: string | undefined;
}

function isTraceHop(value: unknown): value is TraceHop {
  return (
    isRecord(value) &&
    isCount(value["ttl"]) &&
    value["ttl"] >= 1 &&
    isTextList(value["addresses"]) &&
    isCount(value["sent"]) &&
    isCount(value["received"]) &&
    value["received"] <= value["sent"] &&
    (value["received"] > 0) === (value["addresses"].length > 0) &&
    Array.isArray(value["rttMs"]) &&
    value["rttMs"].every(isDuration) &&
    value["rttMs"].length <= value["received"] &&
    optional(value["unreachable"], isText)
  );
}

/** This function tells if the TTL of each hop is larger than the TTL of the hop before it, and not larger than `maxHops`. */
function inOrder(hops: readonly { readonly ttl: number }[], maxHops: number): boolean {
  return hops.every((hop, index) => hop.ttl <= maxHops && (index === 0 || hop.ttl > (hops[index - 1]?.ttl ?? 0)));
}

/** The fact kind `path.trace`. */
export const PATH_TRACE: FactKind<PathTrace> = defineFactKind<PathTrace>({
  kind: "path.trace",
  layer: "path",
  summary: "The hops of the path to one address: the routers that answered each TTL, their round-trip times and the messages of an unreachable address.",
  check: (value): value is PathTrace =>
    isRecord(value) &&
    isText(value["address"]) &&
    isOneOf(TRACE_OUTCOMES, value["outcome"]) &&
    isCount(value["maxHops"]) &&
    Array.isArray(value["hops"]) &&
    value["hops"].every(isTraceHop) &&
    inOrder(value["hops"], value["maxHops"]) &&
    (value["outcome"] !== "reached" || value["hops"].length > 0) &&
    optional(value["detail"], isText),
});

/** One hop of a report of `mtr`: the counts and the times of many cycles of probes with one TTL. */
export interface ReportHop {
  /** The TTL (IPv4) or the hop limit (IPv6) of the probes, from 1. */
  readonly ttl: number;
  /** The address that answered. A hop with no answer has no address. */
  readonly address?: string | undefined;
  /** The number of probes that the tool sent with this TTL. */
  readonly sent: number;
  /** The number of answers. The adapter calculates it from the loss and the number of probes of the report. */
  readonly received: number;
  /** The best round-trip time, in milliseconds. Only a hop with answers has the times. */
  readonly bestMs?: number | undefined;
  /** The mean round-trip time, in milliseconds. */
  readonly meanMs?: number | undefined;
  /** The worst round-trip time, in milliseconds. */
  readonly worstMs?: number | undefined;
}

/** The report of the tool `mtr` for the path to one address. */
export interface PathReport {
  /** The IP address of the target. */
  readonly address: string;
  /** The outcome. A report of `mtr` has no messages of an unreachable address, so it does not have the outcome `unreachable`. */
  readonly outcome: TraceOutcome;
  /** The number of cycles of probes. */
  readonly cycles: number;
  /** The hops in the order of their TTL. */
  readonly hops: readonly ReportHop[];
  /** The text of the tool for the outcome `error`. */
  readonly detail?: string | undefined;
}

function isReportHop(value: unknown): value is ReportHop {
  return (
    isRecord(value) &&
    isCount(value["ttl"]) &&
    value["ttl"] >= 1 &&
    optional(value["address"], isText) &&
    isCount(value["sent"]) &&
    isCount(value["received"]) &&
    value["received"] <= value["sent"] &&
    (value["received"] === 0 || value["address"] !== undefined) &&
    optional(value["bestMs"], isDuration) &&
    optional(value["meanMs"], isDuration) &&
    optional(value["worstMs"], isDuration)
  );
}

/** The fact kind `path.report`. */
export const PATH_REPORT: FactKind<PathReport> = defineFactKind<PathReport>({
  kind: "path.report",
  layer: "path",
  summary: "The hops of the path to one address over many cycles of probes: the address, the loss and the round-trip times of each hop.",
  check: (value): value is PathReport =>
    isRecord(value) &&
    isText(value["address"]) &&
    isOneOf(TRACE_OUTCOMES, value["outcome"]) &&
    value["outcome"] !== "unreachable" &&
    isCount(value["cycles"]) &&
    Array.isArray(value["hops"]) &&
    value["hops"].every(isReportHop) &&
    inOrder(value["hops"], Number.MAX_SAFE_INTEGER) &&
    (value["outcome"] !== "reached" || value["hops"].length > 0) &&
    optional(value["detail"], isText),
});

/** The transport protocols of a throughput test. */
export const THROUGHPUT_PROTOCOLS = ["tcp", "udp"] as const;
export type ThroughputProtocol = (typeof THROUGHPUT_PROTOCOLS)[number];

/**
 * The outcomes of a throughput test.
 *
 * - `measured`: the test ended, and the report has the rates.
 * - `refused`: the server refused the connection. No server listens on the port.
 * - `busy`: the server operates a test for a different client.
 * - `error`: the tool failed, or netdiag cannot read its report.
 */
export const THROUGHPUT_OUTCOMES = ["measured", "refused", "busy", "error"] as const;
export type ThroughputOutcome = (typeof THROUGHPUT_OUTCOMES)[number];

/** One interval of a throughput test: the sum of the streams of the local side. */
export interface ThroughputInterval {
  /** The start of the interval, in milliseconds from the start of the test. */
  readonly startMs: number;
  /** The end of the interval, in milliseconds from the start of the test. */
  readonly endMs: number;
  /** The bytes of the interval. */
  readonly bytes: number;
  /** The rate of the interval, in bits per second. */
  readonly bitsPerSecond: number;
  /** The TCP retransmits of the interval. Only a sender that reads them from its operating system has them. */
  readonly retransmits?: number | undefined;
  /** The UDP datagrams of the interval. */
  readonly datagrams?: number | undefined;
  /** The lost UDP datagrams of the interval. Only a receiver has them. */
  readonly lostDatagrams?: number | undefined;
  /** The UDP jitter of the interval, in milliseconds. Only a receiver has it. */
  readonly jitterMs?: number | undefined;
}

/** The result of a throughput test of the tool `iperf3` against one server. */
export interface PathThroughput {
  /** The IP address of the server. */
  readonly address: string;
  /** The port of the server. */
  readonly port: number;
  /** The transport protocol of the test. */
  readonly protocol: ThroughputProtocol;
  /** This field is true when the server sends and this computer receives (the option `-R`). */
  readonly reverse: boolean;
  /** The number of parallel streams. */
  readonly streams: number;
  /** The planned time of the test, in seconds. */
  readonly seconds: number;
  /** The outcome: `measured`, `refused`, `busy` or `error`. */
  readonly outcome: ThroughputOutcome;
  /** The rate of the sender over the test, in bits per second. With `reverse`, the server is the sender. */
  readonly sentBitsPerSecond?: number | undefined;
  /** The rate of the receiver over the test, in bits per second. A UDP report before iperf3 3.10 does not have it. */
  readonly receivedBitsPerSecond?: number | undefined;
  /** The bytes that the sender sent. */
  readonly sentBytes?: number | undefined;
  /** The bytes that the receiver got. */
  readonly receivedBytes?: number | undefined;
  /** The TCP retransmits of the sender. Only a sender that reads them from its operating system has them. */
  readonly retransmits?: number | undefined;
  /** The mean UDP jitter of the streams, in milliseconds. */
  readonly jitterMs?: number | undefined;
  /** The lost UDP datagrams. */
  readonly lostDatagrams?: number | undefined;
  /** The UDP datagrams of the test. */
  readonly datagrams?: number | undefined;
  /** The intervals of the test, in their order. */
  readonly intervals: readonly ThroughputInterval[];
  /** The text of the tool for each outcome other than `measured`. */
  readonly detail?: string | undefined;
}

function isThroughputInterval(value: unknown): value is ThroughputInterval {
  return (
    isRecord(value) &&
    isDuration(value["startMs"]) &&
    isDuration(value["endMs"]) &&
    value["startMs"] <= value["endMs"] &&
    isCount(value["bytes"]) &&
    isDuration(value["bitsPerSecond"]) &&
    optional(value["retransmits"], isCount) &&
    optional(value["datagrams"], isCount) &&
    optional(value["lostDatagrams"], isCount) &&
    optional(value["jitterMs"], isDuration)
  );
}

/** This function tells if the fields of one protocol are absent from a value of the other protocol. */
function protocolFields(value: Readonly<Record<string, unknown>>): boolean {
  if (value["protocol"] === "tcp") return value["jitterMs"] === undefined && value["lostDatagrams"] === undefined && value["datagrams"] === undefined;
  return value["retransmits"] === undefined;
}

/** The fact kind `path.throughput`. */
export const PATH_THROUGHPUT: FactKind<PathThroughput> = defineFactKind<PathThroughput>({
  kind: "path.throughput",
  layer: "path",
  summary: "The rates of a throughput test of iperf3 against one server: the bits per second, the TCP retransmits, the UDP jitter and loss.",
  check: (value): value is PathThroughput =>
    isRecord(value) &&
    isText(value["address"]) &&
    isPort(value["port"]) &&
    isOneOf(THROUGHPUT_PROTOCOLS, value["protocol"]) &&
    typeof value["reverse"] === "boolean" &&
    isCount(value["streams"]) &&
    value["streams"] >= 1 &&
    isCount(value["seconds"]) &&
    value["seconds"] >= 1 &&
    isOneOf(THROUGHPUT_OUTCOMES, value["outcome"]) &&
    (value["outcome"] !== "measured" || value["sentBitsPerSecond"] !== undefined) &&
    optional(value["sentBitsPerSecond"], isDuration) &&
    optional(value["receivedBitsPerSecond"], isDuration) &&
    optional(value["sentBytes"], isCount) &&
    optional(value["receivedBytes"], isCount) &&
    optional(value["retransmits"], isCount) &&
    optional(value["jitterMs"], isDuration) &&
    optional(value["lostDatagrams"], isCount) &&
    optional(value["datagrams"], isCount) &&
    (typeof value["lostDatagrams"] !== "number" || typeof value["datagrams"] !== "number" || value["lostDatagrams"] <= value["datagrams"]) &&
    protocolFields(value) &&
    Array.isArray(value["intervals"]) &&
    value["intervals"].every(isThroughputInterval) &&
    optional(value["detail"], isText),
});

/** The protocols of the capture filter of a capture. */
export const CAPTURE_PROTOCOLS = ["tcp", "udp", "icmp"] as const;
export type CaptureProtocol = (typeof CAPTURE_PROTOCOLS)[number];

/** The transport protocols of a captured packet. `other` is a packet with no TCP and no UDP header, for example ICMP. */
export const PACKET_PROTOCOLS = ["tcp", "udp", "other"] as const;
export type PacketProtocol = (typeof PACKET_PROTOCOLS)[number];

/**
 * The outcomes of a capture.
 *
 * - `captured`: the capture has one or more packets.
 * - `none`: no packet passed the capture filter in the time of the capture.
 * - `error`: the tool failed, for example without the privilege to capture, or netdiag cannot read its output.
 */
export const CAPTURE_OUTCOMES = ["captured", "none", "error"] as const;
export type CaptureOutcome = (typeof CAPTURE_OUTCOMES)[number];

/**
 * One packet of a capture of `tshark`. The estimators of ND-6 read these records, for example the RTO of RFC 6298 and
 * packet pairs.
 */
export interface CapturedPacket {
  /** The time of the packet, in milliseconds from the first packet of the capture. */
  readonly atMs: number;
  /** The source IP address. */
  readonly src: string;
  /** The destination IP address. */
  readonly dst: string;
  readonly protocol: PacketProtocol;
  readonly srcPort?: number | undefined;
  readonly dstPort?: number | undefined;
  /** The relative TCP sequence number. */
  readonly seq?: number | undefined;
  /** The relative TCP acknowledgment number. */
  readonly ack?: number | undefined;
  /** The bytes of the TCP payload. */
  readonly payload?: number | undefined;
  /** The TCP flags as a number, for example 18 for SYN and ACK. */
  readonly flags?: number | undefined;
  /** This field is true when `tshark` marks the TCP segment as a retransmission. The rule of Karn ignores such a segment. */
  readonly retransmission?: boolean | undefined;
  /** On an ACK: the time from the segment that it acknowledges to the ACK, in milliseconds. */
  readonly ackRttMs?: number | undefined;
  /** The length of the frame, in bytes. */
  readonly bytes: number;
}

/** The capture of the packets of one flow with the tool `tshark`. */
export interface PathCapture {
  /** The IP address of the capture filter. */
  readonly address: string;
  /** The port of the capture filter. A capture with no port takes each port. */
  readonly port?: number | undefined;
  /** The protocol of the capture filter. A capture with no protocol takes each protocol. */
  readonly protocol?: CaptureProtocol | undefined;
  /** The network interface of the capture, for example `eth0`. */
  readonly device: string;
  /** The capture filter that `tshark` received. */
  readonly filter: string;
  /** The outcome: `captured`, `none` or `error`. */
  readonly outcome: CaptureOutcome;
  /** The time of the first packet, as the text of `frame.time_epoch`: seconds since 1970 and a fraction. */
  readonly epoch?: string | undefined;
  /** The packets in the order of the capture. */
  readonly packets: readonly CapturedPacket[];
  /** The number of packets that the capture dropped, when `tshark` tells it. */
  readonly dropped?: number | undefined;
  /** The text of the tool for the outcome `error`. */
  readonly detail?: string | undefined;
}

function isPortNumber(value: unknown): value is number {
  return isCount(value) && value <= 65535;
}

function isCapturedPacket(value: unknown): value is CapturedPacket {
  return (
    isRecord(value) &&
    isDuration(value["atMs"]) &&
    isText(value["src"]) &&
    isText(value["dst"]) &&
    isOneOf(PACKET_PROTOCOLS, value["protocol"]) &&
    optional(value["srcPort"], isPortNumber) &&
    optional(value["dstPort"], isPortNumber) &&
    (value["protocol"] !== "other" || (value["srcPort"] === undefined && value["dstPort"] === undefined)) &&
    optional(value["seq"], isCount) &&
    optional(value["ack"], isCount) &&
    optional(value["payload"], isCount) &&
    optional(value["flags"], isCount) &&
    optional(value["retransmission"], (flag) => typeof flag === "boolean") &&
    optional(value["ackRttMs"], isDuration) &&
    isCount(value["bytes"])
  );
}

/** The fact kind `path.capture`. */
export const PATH_CAPTURE: FactKind<PathCapture> = defineFactKind<PathCapture>({
  kind: "path.capture",
  layer: "path",
  summary: "The packets of one flow from a capture of tshark: the times, the addresses, the ports and the TCP fields of each packet.",
  check: (value): value is PathCapture =>
    isRecord(value) &&
    isText(value["address"]) &&
    optional(value["port"], isPort) &&
    optional(value["protocol"], (protocol) => isOneOf(CAPTURE_PROTOCOLS, protocol)) &&
    isText(value["device"]) &&
    isText(value["filter"]) &&
    isOneOf(CAPTURE_OUTCOMES, value["outcome"]) &&
    Array.isArray(value["packets"]) &&
    value["packets"].every(isCapturedPacket) &&
    (value["outcome"] === "captured") === value["packets"].length > 0 &&
    (value["packets"].length === 0 || isText(value["epoch"])) &&
    optional(value["epoch"], isText) &&
    optional(value["dropped"], isCount) &&
    optional(value["detail"], isText),
});

/**
 * The results of the echo requests of one size with "do not fragment".
 *
 * - `reply`: an echo reply came back, so packets of this size pass.
 * - `too-big`: a router or this computer told that the packet is too large. The message can tell the MTU.
 * - `none`: no reply came back, and no message told that the packet is too large.
 * - `error`: the tool failed, or netdiag cannot read its output.
 */
export const MTU_TRY_RESULTS = ["reply", "too-big", "none", "error"] as const;
export type MtuTryResult = (typeof MTU_TRY_RESULTS)[number];

/** The echo requests of one size in a search for the MTU. */
export interface MtuTry {
  /** The size of the IP packet in bytes, with the IP header and the ICMP header. */
  readonly size: number;
  /** The result: `reply`, `too-big`, `none` or `error`. */
  readonly result: MtuTryResult;
  /** The MTU that the message of the result `too-big` tells, in bytes. Some messages do not tell it. */
  readonly mtu?: number | undefined;
  /** The router that sent the message of the result `too-big`. A message of this computer has no router. */
  readonly from?: string | undefined;
  /** The text of the tool for the results `too-big`, `none` and `error`. */
  readonly detail?: string | undefined;
}

/**
 * The outcomes of a search for the MTU of the path to one address.
 *
 * - `measured`: the smallest size passed, so the search found the MTU.
 * - `none`: the smallest size got no reply. The address does not answer echo requests.
 * - `error`: the tool failed, or netdiag cannot read its output.
 */
export const MTU_OUTCOMES = ["measured", "none", "error"] as const;
export type MtuOutcome = (typeof MTU_OUTCOMES)[number];

/**
 * The two ways in which a path stops a packet above its MTU.
 *
 * - `message`: a router or this computer tells that the packet is too large. Path MTU discovery works.
 * - `silent`: the packet goes away with no message. This is an MTU black hole.
 */
export const MTU_STOPS = ["message", "silent"] as const;
export type MtuStop = (typeof MTU_STOPS)[number];

/** The result of a search for the MTU of the path to one address, with echo requests that have "do not fragment". */
export interface PathMtu {
  /** The IP address of the target. */
  readonly address: string;
  /** The outcome: `measured`, `none` or `error`. */
  readonly outcome: MtuOutcome;
  /** The largest size of the search, in bytes. */
  readonly ceiling: number;
  /** The largest size that passed, in bytes: the MTU of the path, or `ceiling` when each size passed. */
  readonly mtu?: number | undefined;
  /** The way in which the path stopped the next size above `mtu`. When `mtu` is `ceiling`, nothing stopped a size. */
  readonly stop?: MtuStop | undefined;
  /** The sizes in the order of the search. */
  readonly tries: readonly MtuTry[];
  /** The text of the tool for the outcomes `none` and `error`. */
  readonly detail?: string | undefined;
}

function isMtuTry(value: unknown): value is MtuTry {
  return (
    isRecord(value) &&
    isCount(value["size"]) &&
    isOneOf(MTU_TRY_RESULTS, value["result"]) &&
    optional(value["mtu"], isCount) &&
    optional(value["from"], isText) &&
    optional(value["detail"], isText)
  );
}

/**
 * This function tells if the MTU, the ceiling and the stop of a value agree with its outcome. A measured MTU is not above
 * the ceiling, and it has a stop only when it is below the ceiling.
 */
function mtuAgrees(outcome: unknown, mtu: unknown, ceiling: unknown, stop: unknown): boolean {
  if ((outcome === "measured") !== (mtu !== undefined)) return false;
  if (mtu === undefined) return stop === undefined;
  return typeof mtu === "number" && typeof ceiling === "number" && mtu <= ceiling && (mtu < ceiling) === (stop !== undefined);
}

/** The fact kind `path.mtu`. A measured MTU has a stop when it is below the ceiling, and no stop at the ceiling. */
export const PATH_MTU: FactKind<PathMtu> = defineFactKind<PathMtu>({
  kind: "path.mtu",
  layer: "path",
  summary: "The MTU of the path to one address, and the way in which the path stops a larger packet.",
  check: (value): value is PathMtu =>
    isRecord(value) &&
    isText(value["address"]) &&
    isOneOf(MTU_OUTCOMES, value["outcome"]) &&
    isCount(value["ceiling"]) &&
    optional(value["mtu"], isCount) &&
    optional(value["stop"], (stop) => isOneOf(MTU_STOPS, stop)) &&
    Array.isArray(value["tries"]) &&
    value["tries"].every(isMtuTry) &&
    optional(value["detail"], isText) &&
    mtuAgrees(value["outcome"], value["mtu"], value["ceiling"], value["stop"]),
});

/** An interface of this computer that is not loopback, with its link and its addresses. */
export interface AddressedInterface {
  /** The name of the interface. */
  readonly name: string;
  /** The interface is on, and it has a link to its network. */
  readonly link: boolean;
  /** The addresses of the interface as CIDR ranges, with no address of the class `link-local`. */
  readonly addresses: readonly string[];
  /** The interface does not go to a network outside, for example the bridge of a container program or a tunnel. */
  readonly inside?: boolean | undefined;
}

/**
 * The states of the addresses of this computer.
 *
 * An interface with `inside` counts only when its network has the gateway.
 *
 * - `assigned`: an interface with a link has an address. With a gateway, its network has the gateway.
 * - `missing`: an interface has a link and no address of the family of the gateway, for example because no DHCP server answered.
 * - `no-link`: no interface has a link, so the addresses tell nothing.
 */
export const ADDRESS_STATES = ["assigned", "missing", "no-link"] as const;
export type AddressState = (typeof ADDRESS_STATES)[number];

/** The addresses of the interfaces of this computer. */
export interface IpAddresses {
  readonly state: AddressState;
  /** The interfaces that are not loopback, also an interface with no link or with no address. */
  readonly interfaces: readonly AddressedInterface[];
  /** The gateway of the state. */
  readonly gateway?: string | undefined;
}

function isAddressedInterface(value: unknown): value is AddressedInterface {
  return isRecord(value) && isText(value["name"]) && typeof value["link"] === "boolean" && isTextList(value["addresses"]) && optional(value["inside"], (inside) => typeof inside === "boolean");
}

/** The fact kind `ip.address`. */
export const IP_ADDRESS: FactKind<IpAddresses> = defineFactKind<IpAddresses>({
  kind: "ip.address",
  layer: "ip",
  summary: "The interfaces of this computer with their links and their addresses: an address, no address, or no link.",
  check: (value): value is IpAddresses => {
    if (!isRecord(value) || !isOneOf(ADDRESS_STATES, value["state"]) || !optional(value["gateway"], isText)) return false;
    const { state, interfaces, gateway } = value;
    if (!Array.isArray(interfaces) || !interfaces.every(isAddressedInterface)) return false;
    const linked = interfaces.filter((entry) => entry.link && entry.inside !== true);
    if (state === "no-link") return linked.length === 0;
    // An address with a colon is of IPv6. Without a gateway, each family counts.
    const addressed = (entry: AddressedInterface): boolean => entry.addresses.some((cidr) => !isText(gateway) || cidr.includes(":") === gateway.includes(":"));
    if (state === "missing") return !linked.every(addressed);
    return linked.some(addressed) || (isText(gateway) && interfaces.some((entry) => entry.link && addressed(entry)));
  },
});

/**
 * The outcomes of the ARP search for a second host with the address of this computer (RFC 5227).
 *
 * - `none`: no other host answered for the address.
 * - `found`: another host answered, so two hosts have the address.
 * - `error`: the tool could not send the search, for example because it has no permission.
 */
export const DUPLICATE_OUTCOMES = ["none", "found", "error"] as const;
export type DuplicateOutcome = (typeof DUPLICATE_OUTCOMES)[number];

/** The result of the ARP search for a second host with one address of this computer. */
export interface IpDuplicate {
  /** The IPv4 address of this computer. */
  readonly address: string;
  /** The interface of the search. */
  readonly interface: string;
  readonly outcome: DuplicateOutcome;
  /** The MAC address of the other host, in lower case. */
  readonly mac?: string | undefined;
  /** The message of a search that failed. */
  readonly detail?: string | undefined;
}

/** The fact kind `ip.duplicate`. */
export const IP_DUPLICATE: FactKind<IpDuplicate> = defineFactKind<IpDuplicate>({
  kind: "ip.duplicate",
  layer: "ip",
  summary: "The result of the ARP search for a second host with the address of this computer.",
  check: (value): value is IpDuplicate =>
    isRecord(value) &&
    isText(value["address"]) &&
    isText(value["interface"]) &&
    isOneOf(DUPLICATE_OUTCOMES, value["outcome"]) &&
    optional(value["mac"], isMac) &&
    (value["outcome"] === "found") === (value["mac"] !== undefined) &&
    optional(value["detail"], isText),
});

/**
 * The states of a Wi-Fi interface.
 *
 * - `connected`: the interface has a link to an access point.
 * - `disconnected`: the radio is on, but the interface has no link.
 * - `off`: the radio is off. Only Windows and macOS tell this state. On Linux, an interface with the radio off is `disconnected`.
 */
export const WIFI_STATES = ["connected", "disconnected", "off"] as const;
export type WifiState = (typeof WIFI_STATES)[number];

/** The radio bands of Wi-Fi, in GHz. */
export const WIFI_BANDS = ["2.4", "5", "6"] as const;
export type WifiBand = (typeof WIFI_BANDS)[number];

/** The widths of a Wi-Fi channel, in MHz. */
export const WIFI_WIDTHS = [20, 40, 80, 160, 320] as const;

/** The lowest signal or noise level of a Wi-Fi fact, in dBm. A tool gives a lower value when it has no measurement. */
export const WIFI_FLOOR_DBM = -120;

/**
 * The Wi-Fi link of one interface, from the tool of the operating system. Only the state `connected` has the fields of
 * the link. Each field of the link is optional, because each tool gives other fields.
 */
export interface WifiLink {
  /** The name of the interface, for example `wlan0`, `en0` or `Wi-Fi`. `os.networkInterfaces()` uses the same name. */
  readonly interface: string;
  readonly state: WifiState;
  /** The name of the network. macOS and Windows hide it without the location permission. */
  readonly ssid?: string | undefined;
  /** The MAC address of the access point, in lower case. A change of it on one network is a roam. */
  readonly bssid?: string | undefined;
  /** The level of the signal, in dBm. */
  readonly signalDbm?: number | undefined;
  /** The signal quality of Windows, from 0 to 100. An older Windows gives it and no level in dBm. */
  readonly quality?: number | undefined;
  /** The level of the noise, in dBm. */
  readonly noiseDbm?: number | undefined;
  readonly channel?: number | undefined;
  readonly band?: WifiBand | undefined;
  /** The width of the channel, in MHz. */
  readonly widthMhz?: number | undefined;
  /** The rate of the last frames that this computer sent, in Mbit/s. */
  readonly txMbps?: number | undefined;
  /** The rate of the last frames that this computer received, in Mbit/s. */
  readonly rxMbps?: number | undefined;
  /** The standard of the link, for example `802.11ax`. */
  readonly standard?: string | undefined;
  /** The share of the time that the channel is in use, from 0 to 1, as the access point tells it in its beacons. */
  readonly busy?: number | undefined;
  /**
   * The Wi-Fi client of this computer stopped its tries of a network for a time, because the network refused it. For
   * example, the password is wrong. A computer that does not tell this gives no value. Each state can have it.
   */
  readonly refused?: boolean | undefined;
}

const WIFI_LINK_FIELDS = ["ssid", "bssid", "signalDbm", "quality", "noiseDbm", "channel", "band", "widthMhz", "txMbps", "rxMbps", "standard", "busy"] as const;

function isMac(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/.test(value);
}

function isLevel(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= WIFI_FLOOR_DBM && value < 0;
}

function isRate(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** The fact kind `wifi.link`. */
export const WIFI_LINK: FactKind<WifiLink> = defineFactKind<WifiLink>({
  kind: "wifi.link",
  layer: "wifi",
  summary: "The Wi-Fi link of one interface: the state, the access point, the signal, the noise, the channel and the rates.",
  check: (value): value is WifiLink =>
    isRecord(value) &&
    isText(value["interface"]) &&
    isOneOf(WIFI_STATES, value["state"]) &&
    (value["state"] === "connected" || WIFI_LINK_FIELDS.every((field) => value[field] === undefined)) &&
    optional(value["ssid"], isText) &&
    optional(value["bssid"], isMac) &&
    optional(value["signalDbm"], isLevel) &&
    optional(value["quality"], (quality) => isCount(quality) && quality <= 100) &&
    optional(value["noiseDbm"], isLevel) &&
    optional(value["channel"], (channel) => isCount(channel) && channel >= 1 && channel <= 233) &&
    optional(value["band"], (band) => isOneOf(WIFI_BANDS, band)) &&
    optional(value["widthMhz"], (width) => (WIFI_WIDTHS as readonly unknown[]).includes(width)) &&
    optional(value["txMbps"], isRate) &&
    optional(value["rxMbps"], isRate) &&
    optional(value["standard"], isText) &&
    optional(value["busy"], (busy) => typeof busy === "number" && busy >= 0 && busy <= 1) &&
    optional(value["refused"], (refused) => typeof refused === "boolean"),
});

/**
 * The Wi-Fi interfaces of this computer, from the Wi-Fi tool of the operating system. Each interface is in the list, in
 * each state. An empty list tells that the tool found no Wi-Fi interface.
 */
export interface WifiInterfaces {
  /** The names of the interfaces, each one time, in the order of the tool. */
  readonly interfaces: readonly string[];
}

/** The fact kind `wifi.interfaces`. */
export const WIFI_INTERFACES: FactKind<WifiInterfaces> = defineFactKind<WifiInterfaces>({
  kind: "wifi.interfaces",
  layer: "wifi",
  summary: "The Wi-Fi interfaces of this computer, in each state. An empty list tells that the computer has no Wi-Fi interface.",
  check: (value): value is WifiInterfaces =>
    isRecord(value) && isTextList(value["interfaces"]) && new Set(value["interfaces"]).size === value["interfaces"].length,
});

/** The fact kinds of the adapters of outside tools (`@mark1russell7/netdiag/tools`). */
export const TOOL_KINDS: readonly FactKind<unknown>[] = [ICMP_ECHO, PATH_TRACE, PATH_REPORT, PATH_THROUGHPUT, PATH_CAPTURE, PATH_MTU, IP_ADDRESS, IP_DUPLICATE, WIFI_LINK, WIFI_INTERFACES];

/**
 * The outcomes of a lookup of the owner of an address in the public registries.
 *
 * - `found`: a registry gave the network of the address.
 * - `unregistered`: the registry has no network for the address. It gave the status 404.
 * - `special`: the address is in a special-purpose range, for example a private range. netdiag did no lookup.
 * - `unlisted`: the bootstrap of IANA gives no registry for the address, or that registry is not a permitted registry.
 * - `failed`: the lookup gave no usable answer, for example a registry that stopped, or a body that is not RDAP.
 */
export const OWNER_OUTCOMES = ["found", "unregistered", "special", "unlisted", "failed"] as const;

/** The outcome of a lookup of the owner of an address. */
export type OwnerOutcome = (typeof OWNER_OUTCOMES)[number];

/** The network of an address in a registry: the RDAP object of the class `ip network` (RFC 9083). */
export interface OwnerNetwork {
  /** The handle of the network in the registry, for example `NET-192-0-2-0-1`. */
  readonly handle: string;
  /** The name of the network, for example `EXAMPLE-NET`. */
  readonly name?: string | undefined;
  /** The first address of the network. */
  readonly start: string;
  /** The last address of the network. */
  readonly end: string;
  /** The CIDR ranges of the network, from the extension `cidr0`. A registry with no `cidr0` gives no range. */
  readonly cidrs: readonly string[];
  /** The name of the holder: the `fn` of the vCard of the entity with the role `registrant`. */
  readonly holder?: string | undefined;
  /** The first line of the description of the network, for example the `descr` of a RIPE or APNIC record. */
  readonly description?: string | undefined;
  /** The country code of the network, for example `NL`. */
  readonly country?: string | undefined;
  /** The origin AS numbers that the registry keeps for the network, from the extension `arin_originas0`. */
  readonly originAs: readonly number[];
}

/** The owner of one address on a path: the registered network of the address, from a lookup in RDAP. */
export interface PathOwner {
  readonly address: string;
  readonly outcome: OwnerOutcome;
  /** The class of the address for the outcome `special`, for example `private`. */
  readonly class?: string | undefined;
  /** The host of the registry that gave the last answer, for example `rdap.db.ripe.net`. */
  readonly registry?: string | undefined;
  /** The network of the address. Only the outcome `found` has a network. */
  readonly network?: OwnerNetwork | undefined;
  /** The reason in plain words for the outcomes `unlisted` and `failed`. */
  readonly detail?: string | undefined;
}

function isAsNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 4_294_967_295;
}

function isOwnerNetwork(value: unknown): value is OwnerNetwork {
  return (
    isRecord(value) &&
    isText(value["handle"]) &&
    optional(value["name"], isText) &&
    isText(value["start"]) &&
    isText(value["end"]) &&
    isTextList(value["cidrs"]) &&
    optional(value["holder"], isText) &&
    optional(value["description"], isText) &&
    optional(value["country"], isText) &&
    Array.isArray(value["originAs"]) &&
    value["originAs"].every(isAsNumber)
  );
}

/** The fact kind `path.owner`. */
export const PATH_OWNER: FactKind<PathOwner> = defineFactKind<PathOwner>({
  kind: "path.owner",
  layer: "path",
  summary: "The registered network of one address on a path: its handle, its range, its holder and its country, from a lookup in RDAP.",
  check: (value): value is PathOwner =>
    isRecord(value) &&
    isText(value["address"]) &&
    isOneOf(OWNER_OUTCOMES, value["outcome"]) &&
    optional(value["class"], isText) &&
    optional(value["registry"], isText) &&
    optional(value["network"], isOwnerNetwork) &&
    (value["outcome"] === "found") === (value["network"] !== undefined) &&
    (value["outcome"] !== "found" || value["registry"] !== undefined) &&
    (value["outcome"] === "special") === (value["class"] !== undefined) &&
    optional(value["detail"], isText),
});

/**
 * The outcomes of a lookup of the origin AS of an address in the DNS of Team Cymru.
 *
 * - `found`: the DNS gave the BGP prefix of the address and the AS numbers that announce it.
 * - `unrouted`: the DNS gave NXDOMAIN. No BGP route covers the address.
 * - `special`: the address is in a special-purpose range, for example a private range. netdiag did no lookup.
 * - `failed`: the lookup gave no usable answer, for example a time-out, or a TXT record that is not in the format of Team Cymru.
 */
export const ORIGIN_OUTCOMES = ["found", "unrouted", "special", "failed"] as const;

/** The outcome of a lookup of the origin AS of an address. */
export type OriginOutcome = (typeof ORIGIN_OUTCOMES)[number];

/** The origin of one address on a path: the BGP prefix of the address and its origin AS numbers, from the DNS of Team Cymru. */
export interface PathOrigin {
  readonly address: string;
  readonly outcome: OriginOutcome;
  /** The class of the address for the outcome `special`, for example `private`. */
  readonly class?: string | undefined;
  /** The AS numbers that announce the prefix in BGP. Only the outcome `found` has numbers. Two or more numbers tell of a prefix with more origins. */
  readonly originAs?: readonly number[] | undefined;
  /** The BGP prefix of the address, for example `216.90.108.0/24`. Only the outcome `found` has a prefix. */
  readonly prefix?: string | undefined;
  /** The regional registry of the prefix, for example `arin`. */
  readonly registry?: string | undefined;
  /** The country code of the record of the registry, for example `US`. It is not the location of the address. */
  readonly country?: string | undefined;
  /** The date of the allocation of the prefix by the registry, for example `1998-09-25`. */
  readonly allocated?: string | undefined;
  /** The reason in plain words for the outcome `failed`. */
  readonly detail?: string | undefined;
}

/** The fact kind `path.origin`. */
export const PATH_ORIGIN: FactKind<PathOrigin> = defineFactKind<PathOrigin>({
  kind: "path.origin",
  layer: "path",
  summary: "The BGP prefix of one address on a path and the AS numbers that announce it, from the DNS of Team Cymru.",
  check: (value): value is PathOrigin =>
    isRecord(value) &&
    isText(value["address"]) &&
    isOneOf(ORIGIN_OUTCOMES, value["outcome"]) &&
    optional(value["class"], isText) &&
    optional(value["originAs"], (numbers) => Array.isArray(numbers) && numbers.length > 0 && numbers.every(isAsNumber)) &&
    optional(value["prefix"], isText) &&
    (value["outcome"] === "found") === (value["originAs"] !== undefined) &&
    (value["outcome"] === "found") === (value["prefix"] !== undefined) &&
    (value["outcome"] === "special") === (value["class"] !== undefined) &&
    optional(value["registry"], isText) &&
    optional(value["country"], isText) &&
    optional(value["allocated"], isText) &&
    optional(value["detail"], isText),
});

/**
 * The outcomes of a lookup of the DNS zone of a name.
 *
 * - `found`: the DNS gave the SOA record of the zone that holds the name, and the NS records of the zone.
 * - `failed`: the lookup gave no usable answer, for example a time-out, `SERVFAIL` or a zone with no NS records.
 */
export const ZONE_OUTCOMES = ["found", "failed"] as const;

/** The outcome of a lookup of the DNS zone of a name. */
export type ZoneOutcome = (typeof ZONE_OUTCOMES)[number];

/** The DNS zone of one name: the zone that holds the name, its primary server and its name servers. */
export interface NameZone {
  /** The name, in lower case, with no final dot. */
  readonly name: string;
  readonly outcome: ZoneOutcome;
  /** The name of the zone that holds the name, for example `example.com` for `www.example.com`. */
  readonly zone?: string | undefined;
  /** The primary name server of the zone, from the SOA record (MNAME). */
  readonly primary?: string | undefined;
  /** The mailbox of the operator of the zone, from the SOA record (RNAME), in the form of a name. */
  readonly hostmaster?: string | undefined;
  /** The serial number of the zone, from the SOA record. */
  readonly serial?: number | undefined;
  /** The name servers of the zone, from its NS records, in lower case and in order. */
  readonly nameservers?: readonly string[] | undefined;
  /** The target of the CNAME record of the name. The name then depends on the zone of the target too. */
  readonly alias?: string | undefined;
  /** The reason in plain words for the outcome `failed`. */
  readonly detail?: string | undefined;
}

/** The fact kind `dns.zone`. */
export const DNS_ZONE: FactKind<NameZone> = defineFactKind<NameZone>({
  kind: "dns.zone",
  layer: "dns",
  summary: "The DNS zone that holds a name, the primary server of the zone and its name servers.",
  check: (value): value is NameZone =>
    isRecord(value) &&
    isText(value["name"]) &&
    isOneOf(ZONE_OUTCOMES, value["outcome"]) &&
    optional(value["zone"], isText) &&
    optional(value["primary"], isText) &&
    optional(value["hostmaster"], isText) &&
    optional(value["serial"], (serial) => typeof serial === "number" && Number.isInteger(serial) && serial >= 0 && serial <= 0xffffffff) &&
    optional(value["nameservers"], (names) => isTextList(names) && names.length > 0) &&
    optional(value["alias"], isText) &&
    optional(value["detail"], isText) &&
    (value["outcome"] !== "found" || (value["zone"] !== undefined && value["primary"] !== undefined && value["nameservers"] !== undefined)) &&
    (value["outcome"] === "failed") === (value["detail"] !== undefined),
});

/**
 * The outcomes of a lookup of the registration of a name in RDAP.
 *
 * - `found`: the registry of the top-level domain gave the registered domain that holds the name.
 * - `unregistered`: the registry gave the status 404 for the name and for each parent name below the top-level domain.
 * - `unlisted`: the bootstrap of IANA gives no permitted RDAP server with `https` for the top-level domain.
 * - `failed`: the lookup gave no usable answer.
 */
export const REGISTRATION_OUTCOMES = ["found", "unregistered", "unlisted", "failed"] as const;

/** The outcome of a lookup of the registration of a name. */
export type RegistrationOutcome = (typeof REGISTRATION_OUTCOMES)[number];

/** The registration of the domain that holds one name: the registry, the registrar and the dates. */
export interface DomainRegistration {
  /** The name, in lower case, with no final dot. */
  readonly name: string;
  readonly outcome: RegistrationOutcome;
  /** The registered domain that holds the name, for example `example.com` for `www.example.com`. */
  readonly domain?: string | undefined;
  /** The host of the RDAP or WHOIS server of the registry that gave the last answer. */
  readonly registry?: string | undefined;
  /** The name of the registrar of the domain. */
  readonly registrar?: string | undefined;
  /** The IANA Registrar ID of the registrar. */
  readonly registrarId?: string | undefined;
  /** The date of the registration, as the registry gives it. */
  readonly registered?: string | undefined;
  /** The date of the end of the registration, as the registry gives it. */
  readonly expires?: string | undefined;
  /** The name servers of the domain in the registry, in lower case and in order. */
  readonly nameservers?: readonly string[] | undefined;
  /** The status values of the domain, for example `client transfer prohibited`. */
  readonly status?: readonly string[] | undefined;
  /** The reason in plain words for the outcomes `unlisted` and `failed`. */
  readonly detail?: string | undefined;
}

/** The fact kind `dns.registration`. */
export const DNS_REGISTRATION: FactKind<DomainRegistration> = defineFactKind<DomainRegistration>({
  kind: "dns.registration",
  layer: "dns",
  summary: "The registered domain that holds a name, its registry, its registrar and the end of its registration, from a lookup in RDAP or WHOIS.",
  check: (value): value is DomainRegistration =>
    isRecord(value) &&
    isText(value["name"]) &&
    isOneOf(REGISTRATION_OUTCOMES, value["outcome"]) &&
    optional(value["domain"], isText) &&
    optional(value["registry"], isText) &&
    optional(value["registrar"], isText) &&
    optional(value["registrarId"], isText) &&
    optional(value["registered"], isText) &&
    optional(value["expires"], isText) &&
    optional(value["nameservers"], isTextList) &&
    optional(value["status"], isTextList) &&
    optional(value["detail"], isText) &&
    (value["outcome"] !== "found" || (value["domain"] !== undefined && value["registry"] !== undefined)) &&
    (value["outcome"] !== "unregistered" || value["registry"] !== undefined) &&
    (value["outcome"] === "unlisted" || value["outcome"] === "failed") === (value["detail"] !== undefined),
});

/**
 * The outcomes of a lookup of a name in the logs of Certificate Transparency.
 *
 * - `found`: the logs have one certificate or more that is valid for the name and did not expire.
 * - `none`: the search service answered, and the logs have no such certificate.
 * - `failed`: the search service gave no answer that the probe can read. It tells nothing about the name.
 */
export const TRANSPARENCY_OUTCOMES = ["found", "none", "failed"] as const;

/** The outcome of a lookup of a name in the logs of Certificate Transparency. */
export type TransparencyOutcome = (typeof TRANSPARENCY_OUTCOMES)[number];

/** The certificates of one name in the logs of Certificate Transparency. */
export interface NameTransparency {
  /** The name, in lower case, with no final dot. */
  readonly name: string;
  /** The host of the search service that gave the answer. */
  readonly service: string;
  readonly outcome: TransparencyOutcome;
  /** The identity of the certificates: the name, or the wildcard of its parent, for example `*.example.com`. */
  readonly identity?: string | undefined;
  /** The number of the certificates that did not expire. */
  readonly count?: number | undefined;
  /** The names of the issuers, each one time. The list has a limit. */
  readonly issuers?: readonly string[] | undefined;
  /** The last start of the validity of a certificate, as the service gives it. */
  readonly newest?: string | undefined;
  /** The reason in plain words for the outcome `failed`. */
  readonly detail?: string | undefined;
}

/** The fact kind `tls.transparency`. */
export const TLS_TRANSPARENCY: FactKind<NameTransparency> = defineFactKind<NameTransparency>({
  kind: "tls.transparency",
  layer: "tls",
  summary: "The certificates of a name in the logs of Certificate Transparency, from a search service of the logs.",
  check: (value): value is NameTransparency =>
    isRecord(value) &&
    isText(value["name"]) &&
    isText(value["service"]) &&
    isOneOf(TRANSPARENCY_OUTCOMES, value["outcome"]) &&
    optional(value["identity"], isText) &&
    optional(value["count"], isCount) &&
    optional(value["issuers"], isTextList) &&
    optional(value["newest"], isText) &&
    optional(value["detail"], isText) &&
    (value["outcome"] === "found") === (typeof value["count"] === "number" && value["count"] > 0 && value["identity"] !== undefined) &&
    (value["outcome"] === "failed") === (value["detail"] !== undefined),
});

/** The fact kinds of the lookups in the public registries, in the DNS and in the logs of the certificates. */
export const LOOKUP_KINDS: readonly FactKind<unknown>[] = [PATH_OWNER, PATH_ORIGIN, DNS_ZONE, DNS_REGISTRATION, TLS_TRANSPARENCY];
