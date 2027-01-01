import { addressKind, canonicalAddress } from "./address/index.ts";
import { binOf, LOSS_MIN_SENT, PATH_LOSS_BINS, type Bin } from "./diagnosis/bins.ts";
import type { Evidence } from "./diagnosis/model.ts";
import { isFactOf, type Fact, type FactKind } from "./fact.ts";
import { wifiSignalOf } from "./metrics/wifi.ts";
import { HISTORY_KEYS, type HistoryHasher } from "./history.ts";
import { formatTarget, target } from "./target.ts";
import {
  DNS_ANSWER,
  HTTP_RESPONSE,
  ICMP_ECHO,
  IP_ADDRESS,
  IP_DUPLICATE,
  LINK_STATE,
  PATH_MTU,
  PATH_REPORT,
  PATH_TRACE,
  TCP_CONNECT,
  BASELINE_KINDS,
  TLS_HANDSHAKE,
  TLS_TRANSPARENCY,
  WIFI_INTERFACES,
  WIFI_LINK,
  type AddressState,
  type ConnectOutcome,
  type DnsAnswer,
  type DnsOutcome,
  type DuplicateOutcome,
  type EchoOutcome,
  type HandshakeOutcome,
  type HttpResponse,
  type IcmpEcho,
  type IpAddresses,
  type IpDuplicate,
  type LinkState,
  type LinkStateValue,
  type MtuStop,
  type NameTransparency,
  type PathMtu,
  type PathReport,
  type PathTrace,
  type TcpConnect,
  type Baseline,
  type TlsHandshake,
  type TransparencyOutcome,
  type Trust,
  type WifiInterfaces,
  type WifiLink,
} from "./kinds.ts";

// The readers change facts into evidence for the model. Each value that they give is a value of a feature of the
// standard catalog, and a test holds it.

/** A fact that gave no evidence, with the reason in plain words. */
export interface Skipped {
  /** The id of the fact. */
  readonly fact: string;
  /** The reason, in plain words. */
  readonly reason: string;
}

/** The evidence of a list of facts, and the facts that gave no evidence. */
export interface Reading {
  /** The evidence for the model. */
  readonly evidence: readonly Evidence[];
  /** The facts that gave no evidence. */
  readonly skipped: readonly Skipped[];
}

/** The options of `readEvidence`. */
export interface ReadOptions {
  /** This function tells if a fact is about the target (`true`) or about a reference host (`false`). The default is `true`. */
  readonly primary?: ((fact: Fact) => boolean) | undefined;
  /**
   * The IP address of the default gateway. The ICMP echo facts of this address give the feature `gateway.reply`. The
   * ICMP echo facts of the other addresses give the feature `icmp.reply`.
   */
  readonly gateway?: string | undefined;
  /**
   * The keyed hash of the history of the caller. A baseline fact gives a comparison only with a hasher of its key. With no
   * hasher, or with a different key, the features of the history have no value. They do not have the value `changed`.
   */
  readonly history?: HistoryHasher | undefined;
}

// The loss bins are data of the catalog, so they are in the entry ./diagnosis. The reader gives them here too.
export { binOf, LOSS_MIN_SENT, PATH_LOSS_BINS, type Bin } from "./diagnosis/bins.ts";

/** The bins of the feature `dns.time`: the time of an answer of the resolver, in milliseconds. */
export const DNS_TIME_BINS: readonly Bin[] = [{ below: 300, value: "short" }, { value: "long" }];

/**
 * The bins of the feature `clock.time`, on the difference between the clock of a server and the clock of this computer.
 * The difference is in milliseconds, with no sign. The field `date` of HTTP has a step of one second, and a slow response adds some seconds.
 */
export const CLOCK_TIME_BINS: readonly Bin[] = [{ below: 30_000, value: "right" }, { value: "wrong" }];

/** The bins of the feature `wifi.channel`, on the share of the time that the channel is in use. */
export const WIFI_CHANNEL_BINS: readonly Bin[] = [{ below: 0.7, value: "free" }, { value: "busy" }];

/** The value of the feature `address.state` for each state of the addresses of this computer. */
export const ADDRESS_STATE_VALUES: Readonly<Record<AddressState, string>> = { assigned: "assigned", missing: "missing", "no-link": "no-link" };

/** The value of the feature `address.owner` for each outcome of the search for a duplicate address. A search that failed gives no value. */
export const ADDRESS_OWNER_VALUES: Readonly<Partial<Record<DuplicateOutcome, string>>> = { none: "alone", found: "conflict" };

/** The bins of the feature `tcp.time`, in milliseconds. A connect of 900 ms or more sent its SYN again. */
export const TCP_TIME_BINS: readonly Bin[] = [{ below: 150, value: "short" }, { below: 900, value: "long" }, { value: "retry" }];

/** The bins of the feature `tls.ratio`: the time of the TLS handshake divided by the time of the TCP connect. */
export const TLS_RATIO_BINS: readonly Bin[] = [{ below: 3, value: "low" }, { below: 8, value: "mid" }, { value: "high" }];

/** The bins of the feature `http.ttfb`: the time to the first byte divided by the time of the TCP connect. */
export const HTTP_TTFB_BINS: readonly Bin[] = [{ below: 4, value: "low" }, { below: 20, value: "mid" }, { value: "high" }];

/**
 * The smallest time of a TCP connect in a ratio, in milliseconds. On a local link, a ratio with a smaller time measures
 * only the cost of the cryptography.
 */
export const MIN_CONNECT_MS = 1;

/** The value of the feature `dns.answer` for each outcome of a DNS query. `nodata` tells that the name exists. */
export const DNS_ANSWER_VALUES: Readonly<Partial<Record<DnsOutcome, string>>> = {
  ok: "ok",
  nodata: "ok",
  nxdomain: "nxdomain",
  servfail: "servfail",
  refused: "refused",
  timeout: "timeout",
  unreachable: "unreachable",
};

/** The value of the feature `tcp.connect` for each outcome of a TCP connect. */
export const TCP_CONNECT_VALUES: Readonly<Partial<Record<ConnectOutcome, string>>> = {
  connected: "connected",
  refused: "refused",
  timeout: "timeout",
  unreachable: "unreachable",
  reset: "reset",
};

/**
 * The value of the feature `tls.handshake` for each outcome of a TLS handshake. The catalog has no value for `not-tls`
 * and `closed` yet. The lab runs (ND-7) tell which faults cause them.
 */
export const TLS_HANDSHAKE_VALUES: Readonly<Partial<Record<HandshakeOutcome, string>>> = {
  ok: "ok",
  "cert-error": "cert-error",
  alert: "alert",
  timeout: "timeout",
  reset: "reset",
};

/** The value of the feature `tls.trust` for each trust. A chain that ends at no root of the store has no public root. */
export const TLS_TRUST_VALUES: Readonly<Record<Trust, string>> = { public: "public", private: "private", none: "private" };

/** The value of the feature `tls.logged` for each outcome of a lookup in the certificate logs. A lookup that failed gives no value. */
export const TLS_LOGGED_VALUES: Readonly<Partial<Record<TransparencyOutcome, string>>> = { found: "logged", none: "none" };

/** The value of the feature `icmp.reply` for each outcome of the ICMP echo requests to an address. */
export const ICMP_REPLY_VALUES: Readonly<Partial<Record<EchoOutcome, string>>> = { reply: "reply", none: "none", unreachable: "unreachable" };

/** The value of the feature `link.state` for each state of a link fact. */
export const LINK_STATE_VALUES: Readonly<Record<LinkStateValue, string>> = { up: "up", down: "down" };

/**
 * The value of the feature `path.mtu` for each stop of a measured MTU. A measured MTU with no stop has the value `full`.
 * A message makes the value `reduced`, because path MTU discovery works.
 */
export const PATH_MTU_VALUES: Readonly<Record<MtuStop | "full", string>> = { full: "full", message: "reduced", silent: "silent" };

/**
 * The value of the feature `gateway.reply` for each outcome of the ICMP echo requests to the gateway. When this computer
 * tells that the gateway is unreachable, the gateway gives no reply.
 */
export const GATEWAY_REPLY_VALUES: Readonly<Partial<Record<EchoOutcome, string>>> = { reply: "reply", none: "none", unreachable: "none" };



/**
 * The bins of the feature `wifi.signal`, on the signal level in dBm. A level below -75 dBm is weak. A level of -60 dBm or
 * more is strong.
 */
export const WIFI_SIGNAL_BINS: readonly Bin[] = [{ below: -75, value: "weak" }, { below: -60, value: "fair" }, { value: "strong" }];

/** The suffixes of the names of local networks and of the special-use names (RFC 6761, RFC 6762 and RFC 8375). */
export const LOCAL_SUFFIXES: readonly string[] = ["local", "localhost", "test", "invalid", "example", "home.arpa", "internal", "lan", "home", "corp", "intranet", "private"];


/** This function tells if a name is a local name: a name with one label, or a name with a local suffix. */
export function isLocalName(name: string): boolean {
  const lower = name.toLowerCase().replace(/\.$/, "");
  if (!lower.includes(".")) return true;
  return LOCAL_SUFFIXES.some((suffix) => lower === suffix || lower.endsWith(`.${suffix}`));
}

interface Slot {
  readonly feature: string;
  readonly primary: boolean;
  value: string;
  readonly facts: string[];
}

interface Facts {
  readonly dns: Fact<DnsAnswer>[];
  readonly tcp: Fact<TcpConnect>[];
  readonly tls: Fact<TlsHandshake>[];
  readonly logs: Fact<NameTransparency>[];
  readonly baseline: Fact<Baseline>[];
  readonly http: Fact<HttpResponse>[];
  readonly icmp: Fact<IcmpEcho>[];
  readonly report: Fact<PathReport>[];
  readonly trace: Fact<PathTrace>[];
  readonly link: Fact<LinkState>[];
  readonly addresses: Fact<IpAddresses>[];
  readonly duplicates: Fact<IpDuplicate>[];
  readonly mtu: Fact<PathMtu>[];
  readonly wifi: Fact<WifiLink>[];
  readonly radios: Fact<WifiInterfaces>[];
}

/**
 * The fact kinds that each feature of the readers needs. A feature comes from the facts of each kind of one of its sets.
 * For example, `tls.ratio` needs a TLS handshake and the TCP connect before it.
 */
export const FEATURE_SOURCES: Readonly<Record<string, readonly (readonly string[])[]>> = {
  "dns.answer": [[DNS_ANSWER.kind]],
  "dns.address": [[DNS_ANSWER.kind]],
  "dns.time": [[DNS_ANSWER.kind]],
  "ip.family": [[DNS_ANSWER.kind, TCP_CONNECT.kind]],
  "tcp.connect": [[TCP_CONNECT.kind]],
  "tcp.time": [[TCP_CONNECT.kind]],
  "tls.handshake": [[TLS_HANDSHAKE.kind]],
  "tls.trust": [[TLS_HANDSHAKE.kind]],
  "tls.ratio": [[TLS_HANDSHAKE.kind, TCP_CONNECT.kind]],
  "tls.logged": [[TLS_TRANSPARENCY.kind, TLS_HANDSHAKE.kind]],
  ...Object.fromEntries(HISTORY_KEYS.map((key) => [key.feature, [[key.kind.kind, BASELINE_KINDS[key.kind.layer].kind]]])),
  "http.status": [[HTTP_RESPONSE.kind]],
  "http.answer": [[HTTP_RESPONSE.kind]],
  "http.ttfb": [[HTTP_RESPONSE.kind, TCP_CONNECT.kind]],
  "clock.time": [[HTTP_RESPONSE.kind]],
  "link.state": [[LINK_STATE.kind]],
  "address.state": [[IP_ADDRESS.kind]],
  "address.owner": [[IP_DUPLICATE.kind]],
  "gateway.reply": [[ICMP_ECHO.kind]],
  "gateway.loss": [[ICMP_ECHO.kind], [PATH_REPORT.kind]],
  "icmp.reply": [[ICMP_ECHO.kind]],
  "path.loss": [[ICMP_ECHO.kind], [PATH_REPORT.kind]],
  "path.mtu": [[PATH_MTU.kind]],
  "wifi.signal": [[WIFI_LINK.kind]],
  "wifi.state": [[WIFI_INTERFACES.kind], [WIFI_LINK.kind]],
  "wifi.channel": [[WIFI_LINK.kind]],
  "wifi.join": [[WIFI_LINK.kind]],
};

/** The options of `featuresOf`. */
export interface FeaturesOptions {
  /**
   * This option tells if the ICMP echo facts and the path reports are of the gateway (`true`) or of another address
   * (`false`). The default gives the features of the two.
   */
  readonly gateway?: boolean | undefined;
}

/**
 * This function gives the features that the facts of some kinds can give together, in the order of `FEATURE_SOURCES`.
 * The choice of the next probe uses it: a probe gives the facts of its kinds.
 */
export function featuresOf(kinds: readonly string[], options: FeaturesOptions = {}): string[] {
  const have = new Set(kinds);
  const excluded = options.gateway === undefined ? new Set<string>() : options.gateway ? OTHER_ADDRESS_FEATURES : GATEWAY_FEATURES;
  return Object.entries(FEATURE_SOURCES)
    .filter(([feature, sources]) => !excluded.has(feature) && sources.some((source) => source.every((kind) => have.has(kind))))
    .map(([feature]) => feature);
}

/** The features that the echo facts and the path reports give for the gateway only. */
const GATEWAY_FEATURES: ReadonlySet<string> = new Set(["gateway.reply", "gateway.loss"]);

/** The features that the echo facts and the path reports give for each address other than the gateway. */
const OTHER_ADDRESS_FEATURES: ReadonlySet<string> = new Set(["icmp.reply", "path.loss"]);

const READ_KINDS: readonly [keyof Facts, FactKind<unknown>][] = [
  ["dns", DNS_ANSWER],
  ["tcp", TCP_CONNECT],
  ["tls", TLS_HANDSHAKE],
  ["logs", TLS_TRANSPARENCY],
  ...Object.values(BASELINE_KINDS).map((kind): [keyof Facts, FactKind<unknown>] => ["baseline", kind]),
  ["http", HTTP_RESPONSE],
  ["icmp", ICMP_ECHO],
  ["report", PATH_REPORT],
  ["trace", PATH_TRACE],
  ["link", LINK_STATE],
  ["addresses", IP_ADDRESS],
  ["duplicates", IP_DUPLICATE],
  ["mtu", PATH_MTU],
  ["wifi", WIFI_LINK],
  ["radios", WIFI_INTERFACES],
];

/**
 * This function changes facts into evidence for the model.
 *
 * - The reader gives one evidence for each feature, subject and role. When a subject has more facts, the last fact decides.
 * - For `dns.answer`, one answer `ok` of a name and a resolver decides. For `dns.address`, one private address decides.
 * - Each answer of a resolver gives `dns.time`. One short time of a name and a resolver decides, because a lost packet makes one answer late.
 * - The order of the facts is the order of the runner. A ratio uses the last TCP connect before the handshake or the request.
 * - A connect in the bin `retry` sent its SYN again, so its time is not a round trip (Karn's rule). It gives no ratio.
 * - An ICMP echo fact gives `gateway.reply` for the gateway, and `icmp.reply` for each other address.
 * - The loss to the gateway, from ping or from mtr, gives `gateway.loss`, not `path.loss`. Thus a loss past the
 *   gateway shows as a loss of the path with no loss to the gateway.
 * - A link fact gives `link.state`, one for each gateway. A fact `ip.address` gives `address.state` in the same way.
 * - A fact `ip.duplicate` gives `address.owner`, one for each address of this computer.
 * - The offset of the clock of each server gives `clock.time`. One server that agrees with this computer decides.
 * - An HTTP response gives `http.answer`: `limit` for the status 429, and `loop` for a redirect to the URL of its request.
 *   Such a redirect that sets a cookie gives no value, because the next request is then different.
 * - An ICMP echo fact with replies to `LOSS_MIN_SENT` requests or more gives `path.loss`. A report of `mtr` gives it from
 *   the last hop, when the address answered there.
 * - A fact `path.mtu` with the outcome `measured` gives `path.mtu` for its address. `PATH_MTU_VALUES` gives the value.
 * - A family is broken when no connect passes, or when it loses more than half of its packets and the other family none.
 * - When `ip.family` marks one family of a name as broken, a fact of an address of that family gives only `ip.family`.
 *   These facts gave `ip.family`, so a second feature from them counts the same failure two times.
 * - A Wi-Fi fact of a connected interface gives `wifi.signal`, one for each interface. A quality of Windows changes to dBm.
 * - A Wi-Fi fact of a connected interface gives `wifi.state` `connected`. A fact `wifi.interfaces` gives `none` when no
 *   fact tells of a connected interface. Only the list of the interfaces tells that a computer has no Wi-Fi link.
 * - The use of the channel of a connected interface gives `wifi.channel`. A refusal of a network gives `wifi.join`.
 * - A fact with the value of a key of `HISTORY_KEYS` and a baseline of that key and host gives the feature of the key.
 *   The feature is `same` when the baseline has the value, and `changed` when it does not. For example, a handshake
 *   gives `tls.root`.
 * - A fact `tls.transparency` gives `tls.logged` only when a handshake of its name has a private root, and the history
 *   does not explain that root. A name with a public root is in the logs in each case, so the feature then tells nothing.
 * - A trace of `traceroute` gives no evidence. The catalog has no feature for the hops of a path.
 */
export function readEvidence(facts: readonly Fact[], options: ReadOptions = {}): Reading {
  const primaryOf = options.primary ?? (() => true);
  const slots = new Map<string, Slot>();
  const skipped: Skipped[] = [];
  const sorted: Facts = { dns: [], tcp: [], tls: [], logs: [], baseline: [], http: [], icmp: [], report: [], trace: [], link: [], addresses: [], duplicates: [], mtu: [], wifi: [], radios: [] };

  for (const fact of facts) {
    const entry = READ_KINDS.find(([, kind]) => kind.kind === fact.kind);
    if (entry === undefined) skipped.push({ fact: fact.id, reason: `netdiag has no reader for the kind ${fact.kind}.` });
    else if (!entry[1].check(fact.value)) skipped.push({ fact: fact.id, reason: `The value does not pass the check of the kind ${fact.kind}.` });
    else (sorted[entry[0]] as Fact[]).push(fact);
  }

  /** For a fact and a feature that a key of the history explains, the feature of the key. */
  const explained = new Map<string, string>();
  /** This function puts a value in the slot of a feature and a group. A `sticky` value stays when a later fact disagrees. */
  const note = (feature: string, group: string, fact: Fact, value: string, sticky?: string): void => {
    const by = explained.get(`${fact.id}\u0000${feature}`);
    if (by !== undefined) {
      skipped.push({ fact: fact.id, reason: `The value of ${by} is the value of a good check, so it explains ${feature}.` });
      return;
    }
    const primary = primaryOf(fact);
    const key = `${feature}\u0000${primary ? 1 : 0}\u0000${group}`;
    const slot = slots.get(key);
    if (slot === undefined) slots.set(key, { feature, primary, value, facts: [fact.id] });
    else {
      if (slot.value !== sticky) slot.value = value;
      slot.facts.push(fact.id);
    }
  };
  const skip = (fact: Fact, feature: string, outcome: string): void => {
    skipped.push({ fact: fact.id, reason: `The outcome "${outcome}" of ${fact.kind} has no value of the feature ${feature}.` });
  };

  for (const fact of sorted.dns) {
    const answer = fact.value;
    const group = `${answer.name.toLowerCase()}\u0000${answer.resolver}`;
    const value = DNS_ANSWER_VALUES[answer.outcome];
    if (value === undefined) {
      skip(fact, "dns.answer", answer.outcome);
      continue;
    }
    note("dns.answer", group, fact, value, "ok");
    if (value !== "timeout" && value !== "unreachable") note("dns.time", group, fact, binOf(DNS_TIME_BINS, answer.ms), "short");
    if (answer.addresses.length > 0 && !isLocalName(answer.name)) {
      const kinds = answer.addresses.map(addressKind);
      note("dns.address", group, fact, kinds.includes("private") ? "private" : "public", "private");
    }
  }

  const broken = readFamily(sorted, primaryOf, note);
  const reported = new Set<string>();
  /** This function tells if a fact is of an address of a broken family. It gives the reason of the skip one time. */
  const ofBrokenFamily = (fact: Fact, address: string, quiet = false): boolean => {
    const name = broken.get(`${primaryOf(fact) ? 1 : 0}\u0000${canonicalAddress(address)}`);
    if (name === undefined) return false;
    if (!quiet && !reported.has(fact.id)) {
      reported.add(fact.id);
      skipped.push({ fact: fact.id, reason: `The address ${address} is of the broken family of ${name}. Its facts give only ip.family.` });
    }
    return true;
  };

  const subject = (value: { readonly address: string; readonly port: number }): string => `${value.address}\u0000${value.port}`;
  for (const fact of sorted.tcp) {
    const connect = fact.value;
    // A connect to an address of a broken family gave `ip.family`, so it is not a skip.
    if (ofBrokenFamily(fact, connect.address, true)) continue;
    const value = TCP_CONNECT_VALUES[connect.outcome];
    if (value === undefined) {
      skip(fact, "tcp.connect", connect.outcome);
      continue;
    }
    note("tcp.connect", subject(connect), fact, value);
    if (connect.outcome === "connected") note("tcp.time", subject(connect), fact, binOf(TCP_TIME_BINS, connect.ms));
  }

  const connectBefore = (fact: Fact, value: { readonly address: string; readonly port: number }): Fact<TcpConnect> | undefined => {
    let best: Fact<TcpConnect> | undefined;
    for (const tcp of sorted.tcp) {
      const same = tcp.value.address === value.address && tcp.value.port === value.port && primaryOf(tcp) === primaryOf(fact);
      if (!same || tcp.value.outcome !== "connected" || tcp.time.end > fact.time.start) continue;
      if (best === undefined || tcp.time.end >= best.time.end) best = tcp;
    }
    return best;
  };
  const ratio = (ms: number, tcp: Fact<TcpConnect>): number => ms / Math.max(tcp.value.ms, MIN_CONNECT_MS);
  // Karn's rule: the time of a connect that sent its SYN again is not a round trip, so it gives no ratio.
  const roundTrip = (tcp: Fact<TcpConnect> | undefined): Fact<TcpConnect> | undefined => (tcp === undefined || binOf(TCP_TIME_BINS, tcp.value.ms) === "retry" ? undefined : tcp);

  // The baseline of a fact is the last baseline of its key, its host and its role. A baseline with a port compares only
  // with its port. A baseline of another key of hashes gives no comparison: a lost key gives no value, not `changed`.
  // The history comes before the other readers: a key that is `same` explains the features of its `explains`.
  const hasher = options.history;
  for (const fact of sorted.baseline) {
    if (hasher === undefined || fact.value.key !== hasher.id) {
      const why = hasher === undefined ? "The reader has no hasher of the history." : "The key of its hashes is not the key of the hasher of the reader.";
      skipped.push({ fact: fact.id, reason: `${why} The baseline of ${fact.value.feature} gives no comparison.` });
    }
  }
  for (const key of hasher === undefined ? [] : HISTORY_KEYS) {
    const baselines = sorted.baseline.filter((each) => each.value.feature === key.feature && each.value.key === hasher?.id);
    if (hasher === undefined || baselines.length === 0) continue;
    for (const fact of facts) {
      const read = key.read(fact);
      if (read === undefined || (read.address !== undefined && ofBrokenFamily(fact, read.address))) continue;
      const host = target(read.host).host;
      const matches = baselines.filter((each) => each.subject.host === host && (each.subject.port === undefined || each.subject.port === read.port) && primaryOf(each) === primaryOf(fact));
      const baseline = matches.at(-1);
      if (baseline === undefined) continue;
      const same = baseline.value.values.includes(hasher.hash(read.value));
      note(key.feature, `${formatTarget(fact.subject)}\u0000${host}`, fact, same ? "same" : "changed");
      if (same) for (const feature of key.explains) explained.set(`${fact.id}\u0000${feature}`, key.feature);
    }
  }

  for (const fact of sorted.tls) {
    const handshake = fact.value;
    if (ofBrokenFamily(fact, handshake.address)) continue;
    const group = `${subject(handshake)}\u0000${handshake.servername ?? ""}`;
    const value = TLS_HANDSHAKE_VALUES[handshake.outcome];
    if (value === undefined) {
      skip(fact, "tls.handshake", handshake.outcome);
      continue;
    }
    note("tls.handshake", group, fact, value);
    if (handshake.certificate !== undefined) note("tls.trust", group, fact, TLS_TRUST_VALUES[handshake.certificate.trust]);
    const tcp = handshake.outcome === "ok" || handshake.outcome === "cert-error" ? roundTrip(connectBefore(fact, handshake)) : undefined;
    if (tcp !== undefined) note("tls.ratio", group, fact, binOf(TLS_RATIO_BINS, ratio(handshake.ms, tcp)));
  }

  for (const fact of sorted.logs) {
    const value = TLS_LOGGED_VALUES[fact.value.outcome];
    if (value === undefined) {
      skip(fact, "tls.logged", fact.value.outcome);
      continue;
    }
    const open = sorted.tls.some(
      (tls) =>
        tls.value.servername?.toLowerCase() === fact.value.name &&
        tls.value.certificate !== undefined &&
        TLS_TRUST_VALUES[tls.value.certificate.trust] === "private" &&
        primaryOf(tls) === primaryOf(fact) &&
        !explained.has(`${tls.id}\u0000tls.trust`) &&
        !ofBrokenFamily(tls, tls.value.address, true),
    );
    if (open) note("tls.logged", fact.value.name, fact, value);
    else skipped.push({ fact: fact.id, reason: `No handshake of ${fact.value.name} has a private root to explain, so the logs give no evidence.` });
  }

  for (const fact of sorted.http) {
    const response = fact.value;
    if (ofBrokenFamily(fact, response.address)) continue;
    if (response.clockOffsetMs !== undefined) note("clock.time", "", fact, binOf(CLOCK_TIME_BINS, Math.abs(response.clockOffsetMs)), "right");
    const group = [subject(response), response.scheme, response.host, response.method, response.path].join("\u0000");
    const status = statusValue(response);
    if (status === undefined) {
      skip(fact, "http.status", response.outcome === "response" ? `response ${response.status ?? ""}`.trim() : response.outcome);
      continue;
    }
    note("http.status", group, fact, status);
    const answer = answerValue(response);
    if (answer !== undefined) note("http.answer", group, fact, answer);
    const tcp = response.ttfbMs === undefined ? undefined : roundTrip(connectBefore(fact, response));
    if (tcp !== undefined && response.ttfbMs !== undefined) note("http.ttfb", group, fact, binOf(HTTP_TTFB_BINS, ratio(response.ttfbMs, tcp)));
  }

  const gateway = options.gateway === undefined ? undefined : canonicalAddress(options.gateway);
  for (const fact of sorted.icmp) {
    const echo = fact.value;
    const address = canonicalAddress(echo.address);
    if (ofBrokenFamily(fact, address)) continue;
    const isGateway = address === gateway;
    const feature = isGateway ? "gateway.reply" : "icmp.reply";
    const value = (isGateway ? GATEWAY_REPLY_VALUES : ICMP_REPLY_VALUES)[echo.outcome];
    if (value === undefined) {
      skip(fact, feature, echo.outcome);
      continue;
    }
    note(feature, address, fact, value);
  }

  // The feature path.loss comes from ping and from mtr. The facts of both kinds go in the order of the runner.
  const lossFacts = new Set<Fact>([...sorted.icmp, ...sorted.report]);
  for (const fact of facts) {
    if (!lossFacts.has(fact)) continue;
    const loss = lossOf(fact);
    if (typeof loss === "string") skipped.push({ fact: fact.id, reason: loss });
    else if (loss !== undefined && !ofBrokenFamily(fact, loss.address)) {
      note(loss.address === gateway ? "gateway.loss" : "path.loss", loss.address, fact, binOf(PATH_LOSS_BINS, loss.share));
    }
  }

  for (const fact of sorted.mtu) {
    const mtu = fact.value;
    if (ofBrokenFamily(fact, mtu.address)) continue;
    if (mtu.outcome !== "measured") skip(fact, "path.mtu", mtu.outcome);
    else note("path.mtu", canonicalAddress(mtu.address), fact, PATH_MTU_VALUES[mtu.stop ?? "full"]);
  }

  for (const fact of sorted.link) note("link.state", fact.value.gateway ?? "", fact, LINK_STATE_VALUES[fact.value.state]);
  for (const fact of sorted.addresses) note("address.state", fact.value.gateway ?? "", fact, ADDRESS_STATE_VALUES[fact.value.state]);
  for (const fact of sorted.duplicates) {
    const value = ADDRESS_OWNER_VALUES[fact.value.outcome];
    if (value === undefined) skip(fact, "address.owner", fact.value.outcome);
    else note("address.owner", canonicalAddress(fact.value.address), fact, value);
  }

  for (const fact of sorted.wifi) {
    const link = fact.value;
    if (link.busy !== undefined) note("wifi.channel", link.interface, fact, binOf(WIFI_CHANNEL_BINS, link.busy));
    if (link.refused !== undefined) note("wifi.join", link.interface, fact, link.refused ? "refused" : "idle");
    const level = wifiSignalOf(link);
    if (level !== undefined) note("wifi.signal", link.interface, fact, binOf(WIFI_SIGNAL_BINS, level));
    else if (link.state !== "connected") skipped.push({ fact: fact.id, reason: `The Wi-Fi interface ${link.interface} is ${link.state}, so it has no signal.` });
    else skipped.push({ fact: fact.id, reason: `The Wi-Fi fact of ${link.interface} has no signal level and no quality.` });
  }
  // One connected interface makes the state connected, in each order of the facts.
  for (const fact of sorted.radios) note("wifi.state", "", fact, "none", "connected");
  for (const fact of sorted.wifi.filter((each) => each.value.state === "connected")) note("wifi.state", "", fact, "connected", "connected");

  for (const fact of sorted.trace) {
    skipped.push({ fact: fact.id, reason: "The catalog has no feature for the hops of a path. The lab runs fit such a feature later." });
  }

  const evidence = [...slots.values()].map(({ feature, value, primary, facts: ids }) => ({ feature, value, primary, facts: ids }));
  return { evidence, skipped };
}

/**
 * This function gives the share of the probes with an answer, for the feature `path.loss`. It gives a reason when a report
 * of `mtr` gives no evidence, and `undefined` when an echo fact gives no share.
 */
function lossOf(fact: Fact): { readonly address: string; readonly share: number } | string | undefined {
  if (isFactOf(ICMP_ECHO, fact)) {
    const echo = fact.value;
    return echo.received > 0 && echo.sent >= LOSS_MIN_SENT ? { address: canonicalAddress(echo.address), share: echo.received / echo.sent } : undefined;
  }
  if (!isFactOf(PATH_REPORT, fact)) return undefined;
  const report = fact.value;
  const last = report.hops.at(-1);
  if (report.outcome !== "reached" || last === undefined) return `The outcome "${report.outcome}" of ${fact.kind} has no value of the feature path.loss.`;
  if (last.sent < LOSS_MIN_SENT) return `The last hop of the report has ${last.sent} probes. The feature path.loss needs ${LOSS_MIN_SENT} probes or more.`;
  return { address: canonicalAddress(report.address), share: last.received / last.sent };
}

function statusValue(response: HttpResponse): string | undefined {
  if (response.outcome === "error") return undefined;
  if (response.outcome !== "response") return "none";
  const status = response.status ?? 0;
  if (status >= 200 && status < 400) return "ok";
  if (status >= 400 && status < 500) return "client-error";
  if (status >= 500 && status < 600) return "server-error";
  return undefined;
}

/** The statuses that send the client to the address of the field `location` (RFC 9110, section 15.4). */
const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/**
 * This function gives the feature `http.answer` for a response.
 *
 * A redirect to the URL of its own request has no end, because the next request is the same. A response that sets a
 * cookie changes the next request, so its redirect gives no evidence. A loop over two or more URLs does not show here,
 * because the probe sends one request.
 */
function answerValue(response: HttpResponse): string | undefined {
  if (response.outcome !== "response" || response.status === undefined) return undefined;
  if (response.status === 429) return "limit";
  if (!REDIRECTS.has(response.status) || !backToItself(response)) return "other";
  return response.setsCookie === true ? undefined : "loop";
}

/** This function tells if the field `location` of a response gives the URL of its own request. The fragment does not count. */
function backToItself(response: HttpResponse): boolean {
  const location = response.fields["location"];
  if (location === undefined) return false;
  // The field Host can omit the port. Then a server can name its URL with the port or without it.
  const sent = URL.parse(`${response.scheme}://${response.host}${response.path}`);
  const next = sent === null ? null : URL.parse(location, sent);
  if (sent === null || next === null) return false;
  next.hash = "";
  const withPort = new URL(sent);
  withPort.port = String(response.port);
  return next.href === sent.href || next.href === withPort.href;
}

/**
 * This function gives the feature `ip.family` for a name with IPv4 and IPv6 addresses. It needs a TCP connect to an
 * address of each family. It gives the addresses of each broken family, as the key of the role and the address, with the name.
 *
 * A family is broken when none of its addresses connects. It is also broken when it loses more than half of its packets
 * and the other family loses none. A false IPv6 router does this: some packets take the correct router, and one connect
 * can pass. A family with no reply does not count here, because a host can refuse to answer the echo requests.
 *
 * A host that drops only the larger part of the echo requests of one family reads as broken there too. The action is then
 * the other family of the same host, which had no loss.
 */
function readFamily(
  sorted: Facts,
  primaryOf: (fact: Fact) => boolean,
  note: (feature: string, group: string, fact: Fact, value: string) => void,
): ReadonlyMap<string, string> {
  const broken = new Map<string, string>();
  const names = new Map<string, { v4: Set<string>; v6: Set<string>; facts: Fact[]; primary: boolean }>();
  for (const fact of sorted.dns) {
    if (fact.value.outcome !== "ok") continue;
    const key = `${primaryOf(fact) ? 1 : 0}\u0000${fact.value.name.toLowerCase()}`;
    const entry = names.get(key) ?? { v4: new Set<string>(), v6: new Set<string>(), facts: [], primary: primaryOf(fact) };
    for (const address of fact.value.addresses) (fact.value.record === "A" ? entry.v4 : entry.v6).add(address);
    entry.facts.push(fact);
    names.set(key, entry);
  }
  const shares = [...sorted.icmp, ...sorted.report].flatMap((fact) => {
    const loss = lossOf(fact);
    return loss === undefined || typeof loss === "string" ? [] : [{ fact, primary: primaryOf(fact), address: loss.address, bin: binOf(PATH_LOSS_BINS, loss.share) }];
  });
  for (const [key, entry] of names) {
    if (entry.v4.size === 0 || entry.v6.size === 0) continue;
    const tried = sorted.tcp.filter((tcp) => primaryOf(tcp) === entry.primary && (entry.v4.has(tcp.value.address) || entry.v6.has(tcp.value.address)));
    const works = (family: Set<string>): boolean | undefined => {
      const connects = tried.filter((tcp) => family.has(tcp.value.address));
      return connects.length === 0 ? undefined : connects.some((tcp) => tcp.value.outcome === "connected");
    };
    const sharesOf = (family: Set<string>): typeof shares => {
      const own = new Set([...family].map(canonicalAddress));
      return shares.filter((each) => each.primary === entry.primary && own.has(each.address));
    };
    const [shares4, shares6] = [sharesOf(entry.v4), sharesOf(entry.v6)];
    const loses = (family: typeof shares, other: typeof shares): boolean =>
      family.some((each) => each.bin === "most") && other.length > 0 && other.every((each) => each.bin === "none");
    const lost = loses(shares4, shares6) || loses(shares6, shares4);
    const v4 = works(entry.v4) && !loses(shares4, shares6);
    const v6 = works(entry.v6) && !loses(shares6, shares4);
    if (v4 === undefined || v6 === undefined || (!v4 && !v6)) continue;
    const value = v4 && v6 ? "both" : v4 ? "ipv4-only" : "ipv6-only";
    const evidenceFacts = [...entry.facts, ...tried, ...(lost ? [...shares4, ...shares6].map((each) => each.fact) : [])];
    const [first, ...rest] = evidenceFacts;
    if (first === undefined) continue;
    note("ip.family", key, first, value);
    for (const fact of rest) note("ip.family", key, fact, value);
    if (value === "both") continue;
    const name = first.kind === DNS_ANSWER.kind ? (first.value as { readonly name: string }).name : key;
    for (const address of value === "ipv4-only" ? entry.v6 : entry.v4) broken.set(`${entry.primary ? 1 : 0}\u0000${canonicalAddress(address)}`, name);
  }
  return broken;
}
