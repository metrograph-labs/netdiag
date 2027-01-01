import { uniformDouble } from "@mark1russell7/rigor-testkit/arbitrary";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  ADDRESS_OWNER_VALUES,
  ADDRESS_STATE_VALUES,
  BASELINE_KINDS,
  CLOCK_TIME_BINS,
  CONNECT_OUTCOMES,
  DNS_ANSWER,
  DNS_ANSWER_VALUES,
  DNS_OUTCOMES,
  DNS_TIME_BINS,
  FEATURE_SOURCES,
  ECHO_OUTCOMES,
  GATEWAY_REPLY_VALUES,
  HANDSHAKE_OUTCOMES,
  HTTP_OUTCOMES,
  HTTP_RESPONSE,
  HTTP_TTFB_BINS,
  ICMP_ECHO,
  ICMP_REPLY_VALUES,
  IP_ADDRESS,
  IP_DUPLICATE,
  LINK_STATE,
  LINK_STATE_VALUES,
  LOSS_MIN_SENT,
  MTU_OUTCOMES,
  MTU_STOPS,
  PATH_LOSS_BINS,
  PATH_MTU,
  PATH_MTU_VALUES,
  PATH_REPORT,
  PATH_TRACE,
  STANDARD_CATALOG,
  STANDARD_FEATURES,
  TCP_CONNECT,
  TCP_CONNECT_VALUES,
  TCP_TIME_BINS,
  TLS_HANDSHAKE,
  TLS_LOGGED_VALUES,
  TLS_TRANSPARENCY,
  TLS_HANDSHAKE_VALUES,
  TLS_RATIO_BINS,
  TLS_TRUST_VALUES,
  TRUSTS,
  WIFI_CHANNEL_BINS,
  WIFI_INTERFACES,
  WIFI_LINK,
  WIFI_SIGNAL_BINS,
  binOf,
  diagnose,
  featuresOf,
  isLocalName,
  readEvidence,
  target,
  type Baseline,
  type Bin,
  type DnsAnswer,
  type Evidence,
  type Fact,
  type FactKind,
  type HttpResponse,
  type IcmpEcho,
  type IpAddresses,
  type IpDuplicate,
  type LinkState,
  type NameTransparency,
  type PathMtu,
  type PathReport,
  type PathTrace,
  type ReadOptions,
  type TcpConnect,
  type TlsHandshake,
  type Trust,
  type WifiLink,
} from "./index.ts";
import { HISTORY_KEY_BYTES, machineHasher } from "./history-key.ts";

type Entry = readonly [FactKind<unknown>, unknown, number?];

/** This function makes facts in the order of a runner. Each fact starts at the end of the fact before it. */
function factsOf(entries: readonly Entry[]): Fact[] {
  let time = 0;
  return entries.map(([kind, value, ms], index) => {
    const start = time;
    time += ms ?? 1;
    return { id: `f${index}`, kind: kind.kind, layer: kind.layer, subject: target("192.0.2.1"), time: { start, end: time }, source: { probe: "test", version: "1" }, value };
  });
}

const RESOLVER = "192.0.2.53:53";

function dns(name: string, record: "A" | "AAAA", outcome: DnsAnswer["outcome"], addresses: string[] = []): Entry {
  const value: DnsAnswer = { name, record, resolver: RESOLVER, outcome, addresses, ms: 5 };
  return [DNS_ANSWER, value, 5];
}

function tcp(address: string, port: number, outcome: TcpConnect["outcome"], ms = 10): Entry {
  const value: TcpConnect = { address, port, family: address.includes(":") ? 6 : 4, outcome, ms };
  return [TCP_CONNECT, value, ms];
}

function echo(address: string, outcome: IcmpEcho["outcome"], sent = 4, received = outcome === "reply" ? sent : 0): Entry {
  const value: IcmpEcho = { address, outcome, sent, received, rttMs: Array.from({ length: received }, () => 2) };
  return [ICMP_ECHO, value, 50];
}

/** This function makes a report of mtr with two hops. The second hop is the address when the outcome is `reached`. */
function report(address: string, outcome: PathReport["outcome"], sent = LOSS_MIN_SENT, received = sent): Entry {
  const hops = [
    { ttl: 1, address: "192.0.2.254", sent, received: sent },
    outcome === "reached" ? { ttl: 2, address, sent, received } : { ttl: 2, sent, received: 0 },
  ];
  const value: PathReport = outcome === "error" ? { address, outcome, cycles: sent, hops: [], detail: "spawn mtr ENOENT" } : { address, outcome, cycles: sent, hops };
  return [PATH_REPORT, value, 1000];
}

function trace(address: string): Entry {
  const value: PathTrace = { address, outcome: "reached", maxHops: 30, hops: [{ ttl: 1, addresses: [address], sent: 3, received: 3, rttMs: [1, 1, 1] }] };
  return [PATH_TRACE, value, 100];
}

/** This function makes the value of a search for the MTU with the ceiling 1500. A size below the ceiling has a stop. */
function mtu(address: string, outcome: PathMtu["outcome"], size?: number, stop?: PathMtu["stop"]): Entry {
  const value: PathMtu = {
    address,
    outcome,
    ceiling: 1500,
    tries: [],
    ...(size === undefined ? {} : { mtu: size }),
    ...(stop === undefined ? {} : { stop }),
    ...(outcome === "measured" ? {} : { detail: "test" }),
  };
  return [PATH_MTU, value, 2000];
}

function certificate(trust: Trust): NonNullable<TlsHandshake["certificate"]> {
  return {
    subject: "example.com",
    issuer: "Test root",
    names: ["example.com"],
    validFrom: "2026-01-01T00:00:00.000Z",
    validTo: "2027-01-01T00:00:00.000Z",
    fingerprint256: "AA:BB",
    selfSigned: false,
    chain: 2,
    trust,
  };
}

function tls(address: string, outcome: TlsHandshake["outcome"], ms: number, trust?: Trust): Entry {
  const value: TlsHandshake = { address, port: 443, outcome, ms, ...(trust === undefined ? {} : { certificate: certificate(trust) }) };
  return [TLS_HANDSHAKE, value, ms];
}

function http(address: string, outcome: HttpResponse["outcome"], status?: number, ttfbMs?: number): Entry {
  const value: HttpResponse = {
    address,
    port: 443,
    scheme: "https",
    method: "GET",
    host: "example.com",
    path: "/",
    outcome,
    ...(status === undefined ? {} : { status }),
    fields: {},
    bytes: 0,
    truncated: false,
    ...(ttfbMs === undefined ? {} : { ttfbMs }),
    ms: (ttfbMs ?? 0) + 1,
  };
  return [HTTP_RESPONSE, value, value.ms];
}

function valuesOf(evidence: readonly Evidence[], feature: string): string[] {
  return evidence.filter((item) => item.feature === feature).map((item) => item.value);
}

function featureValues(id: string): readonly string[] {
  const feature = STANDARD_FEATURES.find((f) => f.id === id);
  if (feature === undefined) throw new Error(`The catalog has no feature ${id}.`);
  return feature.values;
}

describe("the tables of the readers", () => {
  it.each<[string, Readonly<Record<string, string | undefined>>]>([
    ["dns.answer", DNS_ANSWER_VALUES],
    ["tcp.connect", TCP_CONNECT_VALUES],
    ["tls.handshake", TLS_HANDSHAKE_VALUES],
    ["tls.trust", TLS_TRUST_VALUES],
    ["tls.logged", TLS_LOGGED_VALUES],
    ["icmp.reply", ICMP_REPLY_VALUES],
    ["gateway.reply", GATEWAY_REPLY_VALUES],
    ["link.state", LINK_STATE_VALUES],
    ["address.state", ADDRESS_STATE_VALUES],
    ["address.owner", ADDRESS_OWNER_VALUES],
    ["path.mtu", PATH_MTU_VALUES],
  ])("give only values of the feature %s", (id, table) => {
    for (const value of Object.values(table)) if (value !== undefined) expect(featureValues(id)).toContain(value);
  });

  it.each<[string, readonly Bin[]]>([
    ["tcp.time", TCP_TIME_BINS],
    ["dns.time", DNS_TIME_BINS],
    ["clock.time", CLOCK_TIME_BINS],
    ["wifi.channel", WIFI_CHANNEL_BINS],
    ["tls.ratio", TLS_RATIO_BINS],
    ["http.ttfb", HTTP_TTFB_BINS],
  ])("give each value of the feature %s from a bin", (id, bins) => {
    expect(bins.map((bin) => bin.value)).toEqual(featureValues(id));
    expect(bins.at(-1)?.below).toBeUndefined();
  });

  it("give each value of the feature path.loss from a bin of the share of replies", () => {
    expect(PATH_LOSS_BINS.map((bin) => bin.value).sort()).toEqual([...featureValues("path.loss")].sort());
    expect(PATH_LOSS_BINS.at(-1)?.below).toBeUndefined();
  });

  it("give each value of the feature wifi.signal from a bin of the level in dBm", () => {
    expect(WIFI_SIGNAL_BINS.map((bin) => bin.value).sort()).toEqual([...featureValues("wifi.signal")].sort());
    expect(WIFI_SIGNAL_BINS.at(-1)?.below).toBeUndefined();
    expect([-90, -75.1, -75, -60.1, -60, -30].map((dbm) => binOf(WIFI_SIGNAL_BINS, dbm))).toEqual(["weak", "weak", "fair", "fair", "strong", "strong"]);
  });

  it("put a number at a limit in the next bin", () => {
    expect([149.9, 150, 899, 900, 5000].map((ms) => binOf(TCP_TIME_BINS, ms))).toEqual(["short", "long", "long", "retry", "retry"]);
    expect([2.9, 3, 7.9, 8].map((r) => binOf(TLS_RATIO_BINS, r))).toEqual(["low", "mid", "mid", "high"]);
    expect([9 / 20, 10 / 20, 18 / 20, 19 / 20, 57 / 60, 99 / 100, 1].map((r) => binOf(PATH_LOSS_BINS, r))).toEqual(["most", "high", "high", "some", "some", "some", "none"]);
    expect(() => binOf([{ below: 1, value: "a" }], 2)).toThrow(RangeError);
  });

  it("name only features of the catalog, with the fact kinds of the readers", () => {
    const kinds = [DNS_ANSWER, TCP_CONNECT, TLS_HANDSHAKE, TLS_TRANSPARENCY, HTTP_RESPONSE, ICMP_ECHO, PATH_REPORT, LINK_STATE, IP_ADDRESS, IP_DUPLICATE, PATH_MTU, WIFI_LINK, WIFI_INTERFACES, ...Object.values(BASELINE_KINDS)].map((kind) => kind.kind);
    for (const [feature, sources] of Object.entries(FEATURE_SOURCES)) {
      expect(STANDARD_FEATURES.map((f) => f.id)).toContain(feature);
      for (const source of sources) for (const kind of source) expect(kinds).toContain(kind);
    }
  });

  it("give the features of the kinds of a probe", () => {
    expect(featuresOf([TCP_CONNECT.kind])).toEqual(["tcp.connect", "tcp.time"]);
    expect(featuresOf([TLS_HANDSHAKE.kind])).toEqual(["tls.handshake", "tls.trust"]);
    expect(featuresOf([TLS_HANDSHAKE.kind, TCP_CONNECT.kind])).toEqual(["tcp.connect", "tcp.time", "tls.handshake", "tls.trust", "tls.ratio"]);
    expect(featuresOf([ICMP_ECHO.kind], { gateway: true })).toEqual(["gateway.reply", "gateway.loss"]);
    expect(featuresOf([ICMP_ECHO.kind], { gateway: false })).toEqual(["icmp.reply", "path.loss"]);
    expect(featuresOf([PATH_REPORT.kind, PATH_TRACE.kind])).toEqual(["gateway.loss", "path.loss"]);
    expect(featuresOf([PATH_REPORT.kind], { gateway: false })).toEqual(["path.loss"]);
    expect(featuresOf([LINK_STATE.kind])).toEqual(["link.state"]);
    expect(featuresOf([PATH_MTU.kind])).toEqual(["path.mtu"]);
    expect(featuresOf([WIFI_LINK.kind])).toEqual(["wifi.signal", "wifi.state", "wifi.channel", "wifi.join"]);
    expect(featuresOf([WIFI_INTERFACES.kind])).toEqual(["wifi.state"]);
    expect(featuresOf([IP_ADDRESS.kind, IP_DUPLICATE.kind])).toEqual(["address.state", "address.owner"]);
    expect(featuresOf([DNS_ANSWER.kind])).toEqual(["dns.answer", "dns.address", "dns.time"]);
    expect(featuresOf([HTTP_RESPONSE.kind])).toEqual(["http.status", "http.answer", "clock.time"]);
    expect(featuresOf([])).toEqual([]);
  });

  it("tell a local name", () => {
    expect(["router", "nas.local", "printer.lan", "a.home.arpa", "x.test", "LOCALHOST", "srv.corp."].map(isLocalName)).toEqual([true, true, true, true, true, true, true]);
    expect(["example.com", "example.co.uk", "lan.example.com"].map(isLocalName)).toEqual([false, false, false]);
  });
});

describe("readEvidence", () => {
  it("gives one dns.answer for a name and a resolver, and one answer ok decides", () => {
    const { evidence } = readEvidence(factsOf([dns("example.com", "AAAA", "timeout"), dns("example.com", "A", "ok", ["93.184.216.34"]), dns("example.com", "AAAA", "timeout")]));
    expect(evidence.filter((e) => e.feature === "dns.answer")).toEqual([{ feature: "dns.answer", value: "ok", primary: true, facts: ["f0", "f1", "f2"] }]);
    expect(valuesOf(readEvidence(factsOf([dns("example.com", "AAAA", "nodata")])).evidence, "dns.answer")).toEqual(["ok"]);
    expect(valuesOf(readEvidence(factsOf([dns("example.com", "A", "unreachable")])).evidence, "dns.answer")).toEqual(["unreachable"]);
  });

  it("gives dns.time from the answers of a resolver only, and one short answer decides", () => {
    const time = (...entries: Entry[]): string[] => valuesOf(readEvidence(factsOf(entries)).evidence, "dns.time");
    const late = (record: "A" | "AAAA", outcome: DnsAnswer["outcome"], ms: number): Entry => [DNS_ANSWER, { ...(dns("example.com", record, outcome, outcome === "ok" ? ["93.184.216.34"] : [])[1] as DnsAnswer), ms }];
    expect(time(late("A", "ok", 500), late("AAAA", "nodata", 510))).toEqual(["long"]);
    // One lost query makes one answer late. The other answer tells the time of the resolver.
    expect(time(late("A", "ok", 676), late("AAAA", "nodata", 5))).toEqual(["short"]);
    expect(time(late("A", "ok", 5), late("AAAA", "nodata", 676))).toEqual(["short"]);
    expect(time(late("A", "timeout", 2000), late("AAAA", "unreachable", 1))).toEqual([]);
  });

  it("gives clock.time from the offset of each server, and one server that agrees decides", () => {
    const at = (address: string, clockOffsetMs?: number): Entry => {
      const [kind, value] = http(address, "response", 200, 5);
      return [kind, { ...(value as HttpResponse), clockOffsetMs }];
    };
    const clock = (...entries: Entry[]): string[] => valuesOf(readEvidence(factsOf(entries)).evidence, "clock.time");
    expect(clock(at("192.0.2.1", -900))).toEqual(["right"]);
    expect(clock(at("192.0.2.1", 90_000), at("192.0.2.2", 90_500))).toEqual(["wrong"]);
    expect(clock(at("192.0.2.1", -90_000))).toEqual(["wrong"]);
    // A server with a wrong clock is not a computer with a wrong clock.
    expect(clock(at("192.0.2.1", 90_000), at("192.0.2.2", 200))).toEqual(["right"]);
    expect(clock(at("192.0.2.1", 200), at("192.0.2.2", 90_000))).toEqual(["right"]);
    expect(clock(at("192.0.2.1"))).toEqual([]);
  });

  it("gives address.state and address.owner from the reads of this computer", () => {
    const addresses = (state: IpAddresses["state"], link: boolean, list: string[]): Entry => [IP_ADDRESS, { state, interfaces: [{ name: "eth0", link, addresses: list }] } satisfies IpAddresses];
    const owner = (value: Partial<IpDuplicate>): Entry => [IP_DUPLICATE, { address: "192.0.2.9", interface: "eth0", outcome: "none", ...value }];
    const values = (...entries: Entry[]): string[] => readEvidence(factsOf(entries)).evidence.map(({ feature, value }) => `${feature}=${value}`);
    expect(values(addresses("missing", true, []), owner({ outcome: "found", mac: "02:00:00:00:00:01" }))).toEqual(["address.state=missing", "address.owner=conflict"]);
    expect(values(addresses("no-link", false, ["192.0.2.9/24"]), owner({}))).toEqual(["address.state=no-link", "address.owner=alone"]);
    expect(readEvidence(factsOf([owner({ outcome: "error", detail: "no permission" })]))).toMatchObject({ evidence: [], skipped: [{ fact: "f0" }] });
    // The kind refuses a state that its interfaces do not have.
    expect(readEvidence(factsOf([addresses("missing", true, ["192.0.2.9/24"])])).evidence).toEqual([]);
  });

  it("gives wifi.channel and wifi.join only from a tool that tells them", () => {
    const wifi = (value: Partial<WifiLink>): string[] => {
      const { evidence } = readEvidence(factsOf([[WIFI_LINK, { interface: "wlan0", state: "connected", signalDbm: -50, ...value }]]));
      return ["wifi.channel", "wifi.join"].flatMap((feature) => valuesOf(evidence, feature));
    };
    expect(wifi({})).toEqual([]);
    expect(wifi({ busy: 0.9, refused: false })).toEqual(["busy", "idle"]);
    expect(wifi({ busy: 0.1 })).toEqual(["free"]);
    expect(wifi({ state: "disconnected", signalDbm: undefined, refused: true })).toEqual(["refused"]);
  });

  it("gives dns.address for a public name only, and one private address decides", () => {
    const facts = factsOf([dns("example.com", "A", "ok", ["93.184.216.34"]), dns("example.com", "AAAA", "ok", ["fd00::5"]), dns("router.lan", "A", "ok", ["192.168.1.1"])]);
    expect(readEvidence(facts).evidence.filter((e) => e.feature === "dns.address")).toEqual([{ feature: "dns.address", value: "private", primary: true, facts: ["f0", "f1"] }]);
  });

  it("gives ip.family from the TCP connects to the addresses of each family", () => {
    const answers = [dns("example.com", "A", "ok", ["93.184.216.34"]), dns("example.com", "AAAA", "ok", ["2606:2800::1"])];
    const family = (...connects: Entry[]): string[] => valuesOf(readEvidence(factsOf([...answers, ...connects])).evidence, "ip.family");
    expect(family(tcp("93.184.216.34", 443, "connected"), tcp("2606:2800::1", 443, "timeout"))).toEqual(["ipv4-only"]);
    expect(family(tcp("93.184.216.34", 443, "connected"), tcp("2606:2800::1", 443, "connected"))).toEqual(["both"]);
    expect(family(tcp("93.184.216.34", 443, "refused"), tcp("2606:2800::1", 443, "connected"))).toEqual(["ipv6-only"]);
    expect(family(tcp("93.184.216.34", 443, "connected"))).toEqual([]);
    expect(family(tcp("93.184.216.34", 443, "timeout"), tcp("2606:2800::1", 443, "timeout"))).toEqual([]);
  });

  it("gives only ip.family from the facts of an address of a broken family", () => {
    const answers = [dns("example.com", "A", "ok", ["93.184.216.34"]), dns("example.com", "AAAA", "ok", ["2606:2800::1"])];
    const v6 = [tcp("2606:2800::1", 443, "unreachable"), echo("2606:2800::1", "unreachable"), report("2606:2800::1", "reached", LOSS_MIN_SENT, 0)];
    const { evidence, skipped } = readEvidence(factsOf([...answers, tcp("93.184.216.34", 443, "connected"), echo("93.184.216.34", "reply"), ...v6]));
    expect(evidence.map(({ feature, value }) => `${feature}=${value}`)).toEqual(["dns.answer=ok", "dns.time=short", "dns.address=public", "ip.family=ipv4-only", "tcp.connect=connected", "tcp.time=short", "icmp.reply=reply"]);
    // The connect gave ip.family, so it is not a skip. The echo and the report give their reason one time each.
    const reasons = skipped.map((item) => item.reason);
    expect(reasons.filter((reason) => reason.includes("broken family of example.com"))).toHaveLength(2);
    // With the two families broken, the facts give their features as before.
    const down = readEvidence(factsOf([...answers, tcp("93.184.216.34", 443, "timeout"), ...v6])).evidence;
    expect(valuesOf(down, "ip.family")).toEqual([]);
    expect(valuesOf(down, "tcp.connect")).toEqual(["timeout", "unreachable"]);
    expect(valuesOf(down, "icmp.reply")).toEqual(["unreachable"]);
  });

  it("reads a family as broken when it loses most of its packets and the other family loses none", () => {
    const v4 = "93.184.216.34";
    const v6 = "2606:2800::1";
    const answers = [dns("example.com", "A", "ok", [v4]), dns("example.com", "AAAA", "ok", [v6]), tcp(v4, 443, "connected"), tcp(v6, 443, "connected")];
    const read = (...echoes: Entry[]) => readEvidence(factsOf([...answers, ...echoes])).evidence;
    const family = (...echoes: Entry[]): string[] => valuesOf(read(...echoes), "ip.family");
    const few = echo(v6, "reply", 30, 3);
    expect(family(echo(v4, "reply", 30), few)).toEqual(["ipv4-only"]);
    expect(family(echo(v4, "reply", 30, 3), echo(v6, "reply", 30))).toEqual(["ipv6-only"]);
    // The echo facts that decide are in the evidence, and they give no second feature.
    const decided = read(echo(v4, "reply", 30), few);
    expect(decided.find((each) => each.feature === "ip.family")?.facts).toEqual(["f0", "f1", "f2", "f3", "f4", "f5"]);
    expect(valuesOf(decided, "path.loss")).toEqual(["none"]);
    // A loss of the two families is a loss of the path. A family with no reply can refuse the echo requests.
    expect(family(echo(v4, "reply", 30, 3), few)).toEqual(["both"]);
    expect(family(echo(v4, "reply", 30, 29), few)).toEqual(["both"]);
    expect(family(few)).toEqual(["both"]);
    expect(family(echo(v4, "reply", 30), echo(v6, "none", 30))).toEqual(["both"]);
    expect(family(echo(v4, "reply", 30), echo(v6, "reply", 30, 15))).toEqual(["both"]);
  });

  it("gives tcp.connect from the last fact, and tcp.time only for a connection", () => {
    const { evidence } = readEvidence(factsOf([tcp("192.0.2.1", 443, "timeout", 3000), tcp("192.0.2.1", 443, "connected", 40), tcp("192.0.2.1", 80, "refused", 1)]));
    expect(evidence.map(({ feature, value }) => `${feature}=${value}`)).toEqual(["tcp.connect=connected", "tcp.time=short", "tcp.connect=refused"]);
  });

  it("gives tls.ratio from the last TCP connect before the handshake", () => {
    const facts = factsOf([tcp("192.0.2.1", 443, "connected", 50), tcp("192.0.2.1", 443, "connected", 10), tls("192.0.2.1", "ok", 100, "public")]);
    const { evidence } = readEvidence(facts);
    expect(evidence.filter((e) => e.feature.startsWith("tls.")).map(({ feature, value }) => `${feature}=${value}`)).toEqual(["tls.handshake=ok", "tls.trust=public", "tls.ratio=high"]);
    expect(valuesOf(readEvidence(factsOf([tls("192.0.2.1", "ok", 100, "public")])).evidence, "tls.ratio")).toEqual([]);
  });

  it("gives no ratio against a connect that sent its SYN again (Karn's rule)", () => {
    const retry = [tcp("192.0.2.1", 443, "connected", 1010), tls("192.0.2.1", "ok", 300, "public"), http("192.0.2.1", "response", 200, 400)];
    const { evidence } = readEvidence(factsOf(retry));
    expect(valuesOf(evidence, "tcp.time")).toEqual(["retry"]);
    expect(valuesOf(evidence, "tls.handshake")).toEqual(["ok"]);
    expect(valuesOf(evidence, "tls.ratio")).toEqual([]);
    expect(valuesOf(evidence, "http.status")).toEqual(["ok"]);
    expect(valuesOf(evidence, "http.ttfb")).toEqual([]);
    const long = readEvidence(factsOf([tcp("192.0.2.1", 443, "connected", 800), tls("192.0.2.1", "ok", 900, "public")])).evidence;
    expect(valuesOf(long, "tls.ratio")).toEqual(["low"]);
  });

  it("counts a TCP time below 1 ms as 1 ms in a ratio", () => {
    expect(valuesOf(readEvidence(factsOf([tcp("127.0.0.1", 443, "connected", 0.01), tls("127.0.0.1", "ok", 2, "private")])).evidence, "tls.ratio")).toEqual(["low"]);
  });

  it("gives tls.trust private for a chain with no root of the store", () => {
    expect(valuesOf(readEvidence(factsOf([tls("192.0.2.1", "cert-error", 30, "none")])).evidence, "tls.trust")).toEqual(["private"]);
  });

  it("gives http.status and http.ttfb", () => {
    const status = (entry: Entry): string[] => valuesOf(readEvidence(factsOf([entry])).evidence, "http.status");
    expect([http("192.0.2.1", "response", 204), http("192.0.2.1", "response", 302), http("192.0.2.1", "response", 404), http("192.0.2.1", "response", 503)].map(status)).toEqual([
      ["ok"],
      ["ok"],
      ["client-error"],
      ["server-error"],
    ]);
    expect([http("192.0.2.1", "timeout"), http("192.0.2.1", "reset"), http("192.0.2.1", "protocol")].map(status)).toEqual([["none"], ["none"], ["none"]]);
    const { evidence } = readEvidence(factsOf([tcp("192.0.2.1", 443, "connected", 10), http("192.0.2.1", "response", 200, 250)]));
    expect(valuesOf(evidence, "http.ttfb")).toEqual(["high"]);
  });

  describe("gives http.answer", () => {
    const answer = (status: number, change: Partial<HttpResponse> = {}): string[] => {
      const [kind, value] = http("192.0.2.1", "response", status);
      const fact: Entry = [kind, { ...(value as HttpResponse), ...change }];
      expect(HTTP_RESPONSE.check(fact[1])).toBe(true);
      return valuesOf(readEvidence(factsOf([fact])).evidence, "http.answer");
    };
    const to = (location: string, change: Partial<HttpResponse> = {}): string[] => answer(302, { fields: { location }, ...change });

    it("limit for the status 429, and other for each other status with no redirect", () => {
      expect(answer(429)).toEqual(["limit"]);
      expect([200, 304, 403, 503].map((status) => answer(status, { fields: { location: "/" } }))).toEqual([["other"], ["other"], ["other"], ["other"]]);
      expect(valuesOf(readEvidence(factsOf([http("192.0.2.1", "timeout")])).evidence, "http.answer")).toEqual([]);
    });

    it("loop for a redirect to the URL of its own request, in each form of that URL", () => {
      expect([301, 302, 303, 307, 308].map((status) => answer(status, { fields: { location: "/" } }))).toEqual(Array.from({ length: 5 }, () => ["loop"]));
      for (const location of ["https://example.com/", "https://example.com", "https://EXAMPLE.com:443/#top", "//example.com/", ""]) expect(to(location), location).toEqual(["loop"]);
      expect(to("/a?b=1", { path: "/a?b=1" })).toEqual(["loop"]);
      // The field Host has no port here, so the server can name its URL with the port or without it.
      for (const location of ["https://example.com:8443/", "https://example.com/"]) expect(to(location, { port: 8443 }), location).toEqual(["loop"]);
      expect(to("https://[2001:db8::1]/", { host: "[2001:db8::1]" })).toEqual(["loop"]);
    });

    it("other for a redirect to a different URL, and for a redirect with no URL that a client can read", () => {
      for (const location of ["https://www.example.com/", "http://example.com/", "/login", "/?a=1", "https://example.com:8443/", "https://["]) expect(to(location), location).toEqual(["other"]);
      expect(answer(302)).toEqual(["other"]);
      expect(to("/", { host: "a b" })).toEqual(["other"]);
    });

    it("other for a redirect to itself that sets a cookie, because the next request is different", () => {
      expect(to("/", { setsCookie: true })).toEqual(["other"]);
      expect(to("/", { setsCookie: false })).toEqual(["loop"]);
      expect(to("/login", { setsCookie: true })).toEqual(["other"]);
    });

    it("other for a cookie check, which leaves no fault first and no tie with a limit or a loop", () => {
      const [kind, value] = http("192.0.2.1", "response", 302);
      const fact: Entry = [kind, { ...(value as HttpResponse), fields: { location: "/" }, setsCookie: true }];
      const chance = new Map(diagnose(STANDARD_CATALOG, readEvidence(factsOf([fact])).evidence).causes.map((cause) => [cause.id, cause.probability]));
      for (const id of ["server.limit", "http.redirect-loop"]) expect(chance.get(id) ?? 1, id).toBeLessThan((chance.get("none") ?? 0) / 5);
    });
  });

  it("gives gateway.reply for the gateway and icmp.reply for each other address", () => {
    const facts = factsOf([echo("192.0.2.1", "reply"), echo("198.51.100.7", "none"), echo("203.0.113.9", "unreachable"), echo("::FFFF:192.0.2.1", "unreachable")]);
    const { evidence } = readEvidence(facts, { gateway: "192.0.2.1" });
    expect(evidence.map((e) => [e.feature, e.value, e.facts])).toEqual([
      ["gateway.reply", "none", ["f0", "f3"]],
      ["icmp.reply", "none", ["f1"]],
      ["icmp.reply", "unreachable", ["f2"]],
    ]);
    expect(valuesOf(readEvidence(facts).evidence, "icmp.reply")).toEqual(["unreachable", "none", "unreachable"]);
  });

  it("gives link.state for each gateway of the link facts, and the last fact of a gateway decides", () => {
    const link = (value: LinkState): Entry => [LINK_STATE, value];
    const eth0 = [{ name: "eth0", addresses: ["192.0.2.10/24"] }];
    const facts = factsOf([
      link({ state: "down", interfaces: [], gateway: "192.0.2.1" }),
      link({ state: "up", interfaces: eth0, gateway: "192.0.2.1", via: "eth0" }),
      link({ state: "up", interfaces: eth0 }),
    ]);
    const { evidence, skipped } = readEvidence(facts);
    expect(skipped).toEqual([]);
    expect(evidence.map((e) => [e.feature, e.value, e.facts])).toEqual([
      ["link.state", "up", ["f0", "f1"]],
      ["link.state", "up", ["f2"]],
    ]);
    const broken = readEvidence(factsOf([link({ state: "up", interfaces: [], gateway: "192.0.2.1" })]));
    expect(broken.evidence).toEqual([]);
    expect(broken.skipped[0]?.reason).toBe("The value does not pass the check of the kind link.state.");
  });

  it("gives path.loss only for replies to LOSS_MIN_SENT requests or more", () => {
    const n = LOSS_MIN_SENT;
    const facts = factsOf([echo("192.0.2.1", "reply", n, n), echo("192.0.2.2", "reply", n, n - 1), echo("192.0.2.3", "reply", n, n - 2), echo("192.0.2.4", "reply", n - 1, 1), echo("192.0.2.5", "none", n), echo("192.0.2.6", "reply", n, 3)]);
    expect(valuesOf(readEvidence(facts).evidence, "path.loss")).toEqual(["none", "some", "high", "most"]);
  });

  it("gives gateway.loss for the loss to the gateway, from ping or from mtr, and path.loss for each other address", () => {
    const n = LOSS_MIN_SENT;
    const gateway = "192.0.2.1";
    const facts = factsOf([echo(gateway, "reply", n, n - 1), echo("198.51.100.7", "reply", n, n)]);
    expect(valuesOf(readEvidence(facts, { gateway }).evidence, "gateway.loss")).toEqual(["some"]);
    expect(valuesOf(readEvidence(facts, { gateway }).evidence, "path.loss")).toEqual(["none"]);
    expect(valuesOf(readEvidence(facts).evidence, "path.loss")).toEqual(["some", "none"]);
    const mtr = readEvidence(factsOf([report(gateway, "reached", n, n - 1)]), { gateway }).evidence;
    expect(valuesOf(mtr, "gateway.loss")).toEqual(["some"]);
    expect(valuesOf(mtr, "path.loss")).toEqual([]);
  });

  it("gives path.loss from the last hop of a report of mtr, and the last fact of ping or mtr decides", () => {
    const n = LOSS_MIN_SENT;
    expect(readEvidence(factsOf([report("192.0.2.1", "reached", n, n - 1)])).evidence).toEqual([{ feature: "path.loss", value: "some", primary: true, facts: ["f0"] }]);
    const both = readEvidence(factsOf([report("192.0.2.1", "reached", n, n), echo("192.0.2.1", "reply", n, n - 2)])).evidence;
    expect(both.filter((e) => e.feature === "path.loss")).toEqual([{ feature: "path.loss", value: "high", primary: true, facts: ["f0", "f1"] }]);
  });

  it("gives no evidence for a report that did not reach the address, a short report, or a trace", () => {
    const facts = factsOf([report("192.0.2.1", "stopped"), report("192.0.2.1", "error"), report("192.0.2.1", "reached", LOSS_MIN_SENT - 1), trace("192.0.2.1")]);
    const { evidence, skipped } = readEvidence(facts);
    expect(evidence).toEqual([]);
    expect(skipped.map((s) => s.reason)).toEqual([
      'The outcome "stopped" of path.report has no value of the feature path.loss.',
      'The outcome "error" of path.report has no value of the feature path.loss.',
      `The last hop of the report has ${LOSS_MIN_SENT - 1} probes. The feature path.loss needs ${LOSS_MIN_SENT} probes or more.`,
      "The catalog has no feature for the hops of a path. The lab runs fit such a feature later.",
    ]);
  });

  it("gives path.mtu from a measured MTU, and no evidence for an MTU with no reply or an error", () => {
    const facts = factsOf([
      mtu("192.0.2.1", "measured", 1500),
      mtu("192.0.2.2", "measured", 1400, "message"),
      mtu("192.0.2.3", "measured", 1200, "silent"),
      mtu("192.0.2.4", "none"),
      mtu("192.0.2.5", "error"),
    ]);
    for (const fact of facts) expect(PATH_MTU.check(fact.value), JSON.stringify(fact.value)).toBe(true);
    const { evidence, skipped } = readEvidence(facts);
    expect(valuesOf(evidence, "path.mtu")).toEqual(["full", "reduced", "silent"]);
    expect(skipped.map((s) => s.reason)).toEqual([
      'The outcome "none" of path.mtu has no value of the feature path.mtu.',
      'The outcome "error" of path.mtu has no value of the feature path.mtu.',
    ]);
  });

  it("marks the facts of a reference host", () => {
    const facts = factsOf([tcp("192.0.2.1", 443, "connected"), tcp("198.51.100.1", 443, "connected")]);
    const { evidence } = readEvidence(facts, { primary: (fact) => (fact.value as TcpConnect).address === "192.0.2.1" });
    expect(evidence.filter((e) => e.feature === "tcp.connect").map((e) => e.primary)).toEqual([true, false]);
  });

  it("gives the reason for each fact that gives no evidence", () => {
    const facts = factsOf([
      [{ kind: "wifi.scan", layer: "wifi", summary: "", check: (_value: unknown): _value is unknown => true }, {}],
      [TCP_CONNECT, { address: "192.0.2.1", port: 0, family: 4, outcome: "connected", ms: 1 }],
      tcp("192.0.2.1", 443, "error"),
      dns("example.com", "A", "error"),
      tls("192.0.2.1", "not-tls", 3),
      tls("192.0.2.1", "closed", 3),
      http("192.0.2.1", "error"),
      http("192.0.2.1", "response", 101),
      [ICMP_ECHO, { address: "192.0.2.1", outcome: "error", sent: 0, received: 0, rttMs: [], detail: "spawn ping ENOENT" }],
    ]);
    const { evidence, skipped } = readEvidence(facts);
    expect(evidence).toEqual([]);
    expect(skipped.map((s) => s.fact)).toEqual(["f0", "f1", "f3", "f2", "f4", "f5", "f6", "f7", "f8"]);
    expect(skipped.find((s) => s.fact === "f8")?.reason).toBe('The outcome "error" of icmp.echo has no value of the feature icmp.reply.');
    expect(skipped[0]?.reason).toBe("netdiag has no reader for the kind wifi.scan.");
    expect(skipped[1]?.reason).toBe("The value does not pass the check of the kind tcp.connect.");
    expect(skipped.find((s) => s.fact === "f4")?.reason).toBe('The outcome "not-tls" of tls.handshake has no value of the feature tls.handshake.');
    expect(skipped.find((s) => s.fact === "f7")?.reason).toBe('The outcome "response 101" of http.response has no value of the feature http.status.');
  });
});

describe("the readers and the model", () => {
  const top = (entries: readonly Entry[], primary?: (fact: Fact) => boolean): string | undefined =>
    diagnose(STANDARD_CATALOG, readEvidence(factsOf(entries), { primary }).evidence).causes[0]?.id;

  it("names the cause of each typical case", () => {
    expect(top([dns("example.com", "A", "nxdomain")])).toBe("name.missing");
    expect(top([dns("example.com", "A", "ok", ["93.184.216.34"]), tcp("93.184.216.34", 443, "refused", 20)])).toBe("port.closed");
    expect(top([dns("example.com", "A", "ok", ["93.184.216.34"]), tcp("93.184.216.34", 443, "connected", 20), tls("93.184.216.34", "cert-error", 40, "public")])).toBe("tls.cert-invalid");
    expect(top([dns("example.com", "A", "ok", ["93.184.216.34"]), tcp("93.184.216.34", 443, "connected", 20), tls("93.184.216.34", "ok", 40, "public"), http("93.184.216.34", "response", 503, 30)])).toBe(
      "server.error",
    );
    expect(top([dns("example.com", "A", "ok", ["93.184.216.34"]), tcp("93.184.216.34", 443, "connected", 20), tls("93.184.216.34", "ok", 40, "private"), http("93.184.216.34", "response", 502, 30)])).toBe(
      "proxy.error",
    );
  });

  it("names a silent resolver, not a down interface, when the gateway replies", () => {
    const gateway = "192.0.2.254";
    const cause = (entries: readonly Entry[]): string | undefined => diagnose(STANDARD_CATALOG, readEvidence(factsOf(entries), { gateway }).evidence).causes[0]?.id;
    expect(cause([dns("example.com", "A", "timeout")])).not.toBe("resolver.down");
    expect(cause([dns("example.com", "A", "timeout"), echo(gateway, "reply")])).toBe("resolver.down");
    expect(cause([dns("example.com", "A", "timeout"), echo(gateway, "none")])).toMatch(/^(interface|gateway)\.down$/);
  });

  it("names a resolver with no DNS service only when the gateway replies, because a down interface also gives unreachable", () => {
    const gateway = "192.0.2.254";
    const causes = (entries: readonly Entry[]): string[] => diagnose(STANDARD_CATALOG, readEvidence(factsOf(entries), { gateway }).evidence).causes.map((each) => each.id);
    // c-ares gives ECONNREFUSED when no DNS service listens, and also when the computer has no route for the query.
    expect(causes([dns("example.com", "A", "unreachable")]).slice(0, 2).sort()).toEqual(["interface.down", "resolver.down"]);
    expect(causes([dns("example.com", "A", "unreachable"), echo(gateway, "reply")])[0]).toBe("resolver.down");
    expect(causes([dns("example.com", "A", "unreachable"), echo(gateway, "none")])[0]).toBe("interface.down");
  });

  it("names a captive portal: a private address and a certificate with no root of the store", () => {
    expect(top([dns("example.com", "A", "ok", ["10.0.0.5"]), tcp("10.0.0.5", 443, "connected", 5), tls("10.0.0.5", "cert-error", 12, "none")])).toBe("captive.portal");
  });

  it("names each fault of the host from the one read that tells it", () => {
    const wifi = (value: Partial<WifiLink>): Entry => [WIFI_LINK, { interface: "wlan0", state: "connected", signalDbm: -50, ...value }];
    const works: Entry[] = [dns("example.com", "A", "ok", ["93.184.216.34"]), tcp("93.184.216.34", 443, "connected", 5), echo("93.184.216.34", "reply")];
    const cut: Entry[] = [dns("example.com", "A", "unreachable"), tcp("93.184.216.34", 443, "unreachable"), echo("93.184.216.34", "unreachable")];
    const link = (state: LinkState["state"]): Entry => [LINK_STATE, { state, interfaces: [] }];
    const list: Entry = [WIFI_INTERFACES, { interfaces: ["wlan0"] }];
    const cases: [string, Entry[]][] = [
      ["dhcp.none", [link("down"), [IP_ADDRESS, { state: "missing", interfaces: [{ name: "eth0", link: true, addresses: [] }] }], ...cut]],
      ["interface.down", [link("down"), [IP_ADDRESS, { state: "no-link", interfaces: [{ name: "eth0", link: false, addresses: [] }] }], ...cut]],
      ["address.conflict", [[IP_DUPLICATE, { address: "192.0.2.9", interface: "eth0", outcome: "found", mac: "02:00:00:00:00:01" }], ...works]],
      ["wifi.busy", [wifi({ busy: 0.9, refused: false }), ...works]],
      ["wifi.weak", [wifi({ signalDbm: -85, busy: 0.1, refused: false }), ...works]],
      ["wifi.refused", [list, wifi({ state: "disconnected", signalDbm: undefined, refused: true }), ...works]],
      ["wifi.refused", [link("down"), list, wifi({ state: "disconnected", signalDbm: undefined, refused: true }), ...cut]],
    ];
    for (const [cause, entries] of cases) expect(top(entries), cause).toBe(cause);
    // With no read of its own sign, no visit names the fault.
    for (const [cause, entries] of cases.filter(([each]) => each !== "interface.down")) {
      expect(top(entries.filter(([kind]) => kind !== IP_ADDRESS && kind !== IP_DUPLICATE && kind !== WIFI_LINK)), cause).not.toBe(cause);
    }
  });

  it("names an MTU black hole from a silent stop above the MTU, and not from a stop with a message", () => {
    const connect = tcp("93.184.216.34", 443, "connected", 20);
    expect(top([connect, mtu("93.184.216.34", "measured", 1200, "silent")])).toBe("path.mtu");
    expect(top([connect, mtu("93.184.216.34", "measured", 1400, "message")])).not.toBe("path.mtu");
  });

  it("names a TLS proxy from the target and a reference host", () => {
    const entries = [tcp("93.184.216.34", 443, "connected", 5), tls("93.184.216.34", "ok", 80, "private"), tcp("198.51.100.7", 443, "connected", 6), tls("198.51.100.7", "ok", 90, "private")];
    expect(top(entries, (fact) => (fact.value as { address: string }).address === "93.184.216.34")).toBe("tls.proxy");
  });
});

describe("a property of the readers", () => {
  const address = fc.constantFrom("93.184.216.34", "10.0.0.1", "2606:2800::1", "fd00::1");
  const ms = uniformDouble({ min: 0, max: 5000 });
  const dnsEntry = fc
    .record({ name: fc.constantFrom("example.com", "router.lan"), record: fc.constantFrom("A" as const, "AAAA" as const), outcome: fc.constantFrom(...DNS_OUTCOMES), ms })
    .map(({ name, record, outcome, ms: time }): Entry => {
      const addresses = outcome !== "ok" ? [] : record === "A" ? ["93.184.216.34", "10.0.0.1"] : ["2606:2800::1"];
      return [DNS_ANSWER, { name, record, resolver: RESOLVER, outcome, addresses, ms: time }, 1];
    });
  const tcpEntry = fc.record({ address, port: fc.constantFrom(80, 443), outcome: fc.constantFrom(...CONNECT_OUTCOMES), ms }).map(
    (v): Entry => [TCP_CONNECT, { ...v, family: v.address.includes(":") ? 6 : 4 }, Math.max(v.ms, 0.001)],
  );
  const tlsEntry = fc.record({ address, outcome: fc.constantFrom(...HANDSHAKE_OUTCOMES), ms, trust: fc.option(fc.constantFrom(...TRUSTS), { nil: undefined }) }).map(
    ({ trust, ...v }): Entry => [TLS_HANDSHAKE, { ...v, port: 443, ...(trust === undefined ? {} : { certificate: certificate(trust) }) }, 1],
  );
  const icmpEntry = fc
    .record({ address, outcome: fc.constantFrom(...ECHO_OUTCOMES), sent: fc.integer({ min: 1, max: 40 }), share: uniformDouble({ min: 0, max: 1 }) })
    .map(({ address: a, outcome, sent, share }) => echo(a, outcome, outcome === "error" ? 0 : sent, outcome === "reply" ? Math.max(1, Math.round(share * sent)) : 0));
  const reportEntry = fc
    .record({ address, outcome: fc.constantFrom("reached" as const, "stopped" as const, "error" as const), sent: fc.integer({ min: 1, max: 40 }), share: uniformDouble({ min: 0, max: 1 }) })
    .map(({ address: a, outcome, sent, share }) => report(a, outcome, sent, Math.max(1, Math.round(share * sent))));
  const traceEntry = address.map((a) => trace(a));
  const mtuEntry = fc
    .record({ address, outcome: fc.constantFrom(...MTU_OUTCOMES), stop: fc.option(fc.constantFrom(...MTU_STOPS), { nil: undefined }), size: fc.integer({ min: 68, max: 1499 }) })
    .map(({ address: a, outcome, stop, size }) => (outcome !== "measured" ? mtu(a, outcome) : stop === undefined ? mtu(a, outcome, 1500) : mtu(a, outcome, size, stop)));
  const httpEntry = fc
    .record({ address, outcome: fc.constantFrom(...HTTP_OUTCOMES), status: fc.constantFrom(101, 200, 302, 404, 503), ttfb: fc.option(ms, { nil: undefined }) })
    .map(({ address: a, outcome, status, ttfb }) => http(a, outcome, outcome === "response" ? status : undefined, outcome === "response" ? ttfb : undefined));

  it("gives only evidence that the model uses, and accounts for each fact", () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(dnsEntry, tcpEntry, tlsEntry, httpEntry, icmpEntry, reportEntry, traceEntry, mtuEntry), { maxLength: 24 }), fc.boolean(), fc.option(address, { nil: undefined }), (entries, split, gateway) => {
        const facts = factsOf(entries);
        for (const fact of facts) expect([DNS_ANSWER, TCP_CONNECT, TLS_HANDSHAKE, HTTP_RESPONSE, ICMP_ECHO, PATH_REPORT, PATH_TRACE, PATH_MTU].find((k) => k.kind === fact.kind)?.check(fact.value)).toBe(true);
        const reading = readEvidence(facts, { ...(split ? { primary: (fact: Fact) => Number(fact.id.slice(1)) % 2 === 0 } : {}), gateway });
        expect(diagnose(STANDARD_CATALOG, reading.evidence).ignored).toEqual([]);
        const seen = new Set([...reading.evidence.flatMap((e) => e.facts ?? []), ...reading.skipped.map((s) => s.fact)]);
        expect([...seen].sort()).toEqual(facts.map((f) => f.id).sort());
        const keys = reading.evidence.map((e) => `${e.feature}|${String(e.primary)}|${(e.facts ?? []).join(",")}`);
        expect(new Set(keys).size).toBe(keys.length);
      }),
      { seed: 20261115, numRuns: 300 },
    );
  });

  it("give only the features that featuresOf names for the kinds of the facts", () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(dnsEntry, tcpEntry, tlsEntry, httpEntry, icmpEntry, reportEntry, traceEntry, mtuEntry), { maxLength: 24 }), fc.option(address, { nil: undefined }), (entries, gateway) => {
        const facts = factsOf(entries);
        const kinds = [...new Set(facts.map((fact) => fact.kind))];
        const named = new Set(featuresOf(kinds, gateway === undefined ? { gateway: false } : {}));
        for (const evidence of readEvidence(facts, { gateway }).evidence) expect(named).toContain(evidence.feature);
      }),
      { seed: 20261116, numRuns: 300 },
    );
  });
});

function wifi(link: WifiLink): Entry {
  return [WIFI_LINK, link, 1];
}

function radios(...interfaces: string[]): Entry {
  return [WIFI_INTERFACES, { interfaces }, 1];
}

describe("the reader of the Wi-Fi link", () => {
  it("gives wifi.signal for each connected interface, from the level or from the quality of Windows", () => {
    const { evidence, skipped } = readEvidence(
      factsOf([
        wifi({ interface: "wlan0", state: "connected", signalDbm: -52 }),
        wifi({ interface: "Wi-Fi", state: "connected", quality: 30 }),
        wifi({ interface: "en0", state: "connected", quality: 70 }),
      ]),
    );
    expect(evidence).toEqual([
      { feature: "wifi.signal", value: "strong", primary: true, facts: ["f0"] },
      { feature: "wifi.signal", value: "weak", primary: true, facts: ["f1"] },
      { feature: "wifi.signal", value: "fair", primary: true, facts: ["f2"] },
      { feature: "wifi.state", value: "connected", primary: true, facts: ["f0", "f1", "f2"] },
    ]);
    expect(skipped).toEqual([]);
  });

  it("lets the last fact of an interface decide", () => {
    const facts = factsOf([wifi({ interface: "wlan0", state: "connected", signalDbm: -50 }), wifi({ interface: "wlan0", state: "connected", signalDbm: -80 })]);
    expect(readEvidence(facts).evidence).toEqual([
      { feature: "wifi.signal", value: "weak", primary: true, facts: ["f0", "f1"] },
      { feature: "wifi.state", value: "connected", primary: true, facts: ["f0", "f1"] },
    ]);
  });

  it("gives no signal for an interface with no link, or with no level and no quality", () => {
    const { evidence, skipped } = readEvidence(factsOf([wifi({ interface: "wlan1", state: "off" }), wifi({ interface: "wlan0", state: "connected", channel: 6 })]));
    expect(evidence).toEqual([{ feature: "wifi.state", value: "connected", primary: true, facts: ["f1"] }]);
    expect(skipped.map((item) => item.fact)).toEqual(["f0", "f1"]);
    expect(skipped[0]?.reason).toContain("off");
  });

  it("gives the state none only from a list of the interfaces, and connected from one connected interface in each order", () => {
    const state = (...entries: Entry[]) => readEvidence(factsOf(entries)).evidence.filter((each) => each.feature === "wifi.state");
    expect(state(radios())).toEqual([{ feature: "wifi.state", value: "none", primary: true, facts: ["f0"] }]);
    expect(state(radios("wlan0"), wifi({ interface: "wlan0", state: "off" })).map((each) => each.value)).toEqual(["none"]);
    expect(state(radios("wlan0", "wlan1"), wifi({ interface: "wlan0", state: "connected", signalDbm: -50 }), wifi({ interface: "wlan1", state: "off" }))).toEqual([
      { feature: "wifi.state", value: "connected", primary: true, facts: ["f0", "f1"] },
    ]);
    expect(state(wifi({ interface: "wlan0", state: "connected", signalDbm: -50 }), radios("wlan0")).map((each) => each.value)).toEqual(["connected"]);
    // With no list, a link that is not connected does not tell that the computer has no Wi-Fi link.
    expect(state(wifi({ interface: "wlan0", state: "off" }))).toEqual([]);
  });

  it("gives a value of the feature for each level and quality in the range of the kind", () => {
    fc.assert(
      fc.property(fc.oneof(fc.record({ signalDbm: fc.integer({ min: -120, max: -1 }) }), fc.record({ quality: fc.integer({ min: 0, max: 100 }) })), (fields) => {
        const link: WifiLink = { interface: "wlan0", state: "connected", ...fields };
        expect(WIFI_LINK.check(link)).toBe(true);
        const [item] = readEvidence(factsOf([wifi(link)])).evidence;
        expect(featureValues("wifi.signal")).toContain(item?.value);
      }),
      { seed: 20261115, numRuns: 500 },
    );
  });
});

describe("the reader of the certificate logs", () => {
  const names = (id: string, value: Partial<NameTransparency> & Pick<NameTransparency, "outcome">): Fact => ({
    id,
    kind: TLS_TRANSPARENCY.kind,
    layer: "tls",
    subject: target("a.test"),
    time: { start: 5, end: 6 },
    source: { probe: "test", version: "1" },
    value: { name: "a.test", service: "logs.test", ...value },
  });
  const found = names("l", { outcome: "found", identity: "a.test", count: 2 });
  const handshake = (id: string, trust: Trust, root = "AB:CD"): Fact => ({
    ...names(id, { outcome: "none" }),
    kind: TLS_HANDSHAKE.kind,
    subject: target("192.0.2.1", 443),
    time: { start: 0, end: 1 },
    value: { address: "192.0.2.1", port: 443, servername: "A.test", outcome: "ok", ms: 20, certificate: { ...certificate(trust), root } } satisfies TlsHandshake,
  });
  const logged = (facts: readonly Fact[], options: ReadOptions = {}): string[] => valuesOf(readEvidence(facts, options).evidence, "tls.logged");

  it("gives tls.logged for a name with a private root, from the outcome of the lookup", () => {
    expect(logged([handshake("h", "private"), found])).toEqual(["logged"]);
    expect(logged([handshake("h", "none"), found])).toEqual(["logged"]);
    expect(logged([handshake("h", "private"), names("l", { outcome: "none" })])).toEqual(["none"]);
  });

  it("gives no evidence for a name with a public root, for another role or for a lookup that failed, and tells why", () => {
    const open = readEvidence([handshake("h", "public"), found]);
    expect(valuesOf(open.evidence, "tls.logged")).toEqual([]);
    expect(open.skipped).toContainEqual({ fact: "l", reason: "No handshake of a.test has a private root to explain, so the logs give no evidence." });
    expect(logged([found])).toEqual([]);
    expect(logged([handshake("h", "private"), found], { primary: (fact) => fact.id === "l" })).toEqual([]);
    const failed = readEvidence([handshake("h", "private"), names("l", { outcome: "failed", detail: "no answer" })]);
    expect(valuesOf(failed.evidence, "tls.logged")).toEqual([]);
    expect(failed.skipped.map((each) => each.fact)).toEqual(["l"]);
  });

  it("gives no evidence for a private root of a good check: the history explains it", () => {
    const hasher = machineHasher(new Uint8Array(HISTORY_KEY_BYTES).fill(3));
    const baseline = (root: string): Fact => ({
      ...names("b", { outcome: "none" }),
      kind: BASELINE_KINDS.tls.kind,
      time: { start: 0, end: 0 },
      value: { feature: "tls.root", values: [hasher.hash(root)], checked: "2026-11-18T12:00:00.000Z", key: hasher.id } satisfies Baseline,
    });
    expect(logged([baseline("AB:CD"), handshake("h", "private"), found], { history: hasher })).toEqual([]);
    expect(logged([baseline("EE:FF"), handshake("h", "private"), found], { history: hasher })).toEqual(["logged"]);
  });
});

describe("the reader of the history", () => {
  const hasher = machineHasher(new Uint8Array(HISTORY_KEY_BYTES).fill(3));
  const ROOT = "AB:CD";
  const fact = (id: string, kind: FactKind<unknown>, subject: string, port: number | undefined, value: unknown): Fact => ({
    id,
    kind: kind.kind,
    layer: kind.layer,
    subject: target(subject, port),
    time: { start: 0, end: 1 },
    source: { probe: "test", version: "1" },
    value,
  });
  const handshake = (id: string, address: string, root: string, servername = "a.test", port = 443): Fact =>
    fact(id, TLS_HANDSHAKE, address, port, { address, port, servername, outcome: "ok", ms: 20, certificate: { ...certificate("public"), root } } satisfies TlsHandshake);
  const baseline = (id: string, host: string, roots: readonly string[], port?: number, key = hasher.id): Fact =>
    fact(id, BASELINE_KINDS.tls, host, port, { feature: "tls.root", values: roots.map(hasher.hash), checked: "2026-11-18T12:00:00.000Z", key } satisfies Baseline);
  const roots = (facts: readonly Fact[], options: ReadOptions = { history: hasher }): string[] => valuesOf(readEvidence(facts, options).evidence, "tls.root");

  it("gives tls.root same for a root of the history, and changed for a different root", () => {
    expect(roots([baseline("b", "a.test", [ROOT, "EE:FF"]), handshake("h", "192.0.2.1", ROOT)])).toEqual(["same"]);
    expect(roots([baseline("b", "a.test", ["EE:FF"]), handshake("h", "192.0.2.1", ROOT)])).toEqual(["changed"]);
  });

  it("reads no tls.trust of a handshake with the root of a good check, and tells why, and reads it with a changed root", () => {
    const same = readEvidence([baseline("b", "a.test", [ROOT]), handshake("h", "192.0.2.1", ROOT)], { history: hasher });
    expect(valuesOf(same.evidence, "tls.trust")).toEqual([]);
    expect(valuesOf(same.evidence, "tls.handshake")).toEqual(["ok"]);
    expect(same.skipped.find((each) => each.fact === "h")?.reason).toBe("The value of tls.root is the value of a good check, so it explains tls.trust.");
    const changed = readEvidence([baseline("b", "a.test", ["EE:FF"]), handshake("h", "192.0.2.1", ROOT)], { history: hasher });
    expect(valuesOf(changed.evidence, "tls.trust")).toEqual(["public"]);
    expect(valuesOf(readEvidence([handshake("h", "192.0.2.1", ROOT)], { history: hasher }).evidence, "tls.trust")).toEqual(["public"]);
  });

  it("gives no tls.root with no history, with no hasher, or with the hasher of a different key, and tells why", () => {
    expect(roots([handshake("h", "192.0.2.1", ROOT)])).toEqual([]);
    const facts = [baseline("b", "a.test", ["EE:FF"]), handshake("h", "192.0.2.1", ROOT)];
    const plain = readEvidence(facts);
    expect(valuesOf(plain.evidence, "tls.root")).toEqual([]);
    expect(plain.skipped.find((each) => each.fact === "b")?.reason).toContain("no hasher");
    const other = machineHasher(new Uint8Array(HISTORY_KEY_BYTES).fill(4));
    const rotated = readEvidence(facts, { history: other });
    expect(valuesOf(rotated.evidence, "tls.root")).toEqual([]);
    expect(rotated.skipped.find((each) => each.fact === "b")?.reason).toContain("not the key");
    expect(roots([baseline("b", "a.test", [ROOT], undefined, other.id), baseline("c", "a.test", ["EE:FF"]), handshake("h", "192.0.2.1", ROOT)])).toEqual(["changed"]);
  });

  it("compares a handshake only with the baseline of its host, its port and its role", () => {
    expect(roots([baseline("b", "b.test", ["EE:FF"]), handshake("h", "192.0.2.1", ROOT)])).toEqual([]);
    expect(roots([baseline("b", "a.test", ["EE:FF"], 8443), handshake("h", "192.0.2.1", ROOT)])).toEqual([]);
    expect(roots([baseline("b", "a.test", ["EE:FF"], 443), handshake("h", "192.0.2.1", ROOT)])).toEqual(["changed"]);
    const reference = (each: Fact): boolean => each.id !== "h";
    expect(roots([baseline("b", "a.test", ["EE:FF"]), handshake("h", "192.0.2.1", ROOT)], { history: hasher, primary: reference })).toEqual([]);
    expect(roots([baseline("b", "192.0.2.1", ["EE:FF"]), handshake("h", "192.0.2.1", ROOT, undefined)].map((each) => (each.id === "h" ? { ...each, value: { ...(each.value as TlsHandshake), servername: undefined } } : each)))).toEqual(["changed"]);
  });

  it("takes the last baseline of a host, and gives one value for each address of the host", () => {
    const facts = [baseline("b1", "a.test", [ROOT]), baseline("b2", "a.test", ["EE:FF"]), handshake("h1", "192.0.2.1", ROOT), handshake("h2", "192.0.2.2", "EE:FF")];
    expect(roots(facts)).toEqual(["changed", "same"]);
  });
});
