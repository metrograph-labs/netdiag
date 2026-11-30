import { fakeClock } from "@mark1russell7/algebra/clock";
import { startDnsServer, type DnsServer } from "@netdiag/fixtures";
import { afterEach, describe, expect, it } from "vitest";
import { DNS_ZONE, createRunner, isFactOf, scopeOf, type Fact, type Grant, type NameZone, type Runner, target } from "../index.ts";
import { nodeResolveZone } from "../probes/native.ts";
import { MAX_ZONE_NAMES, decideZone, zoneName, zoneProbe, type ZoneAnswer, type ZoneQuery, type ZoneResolve } from "./zone.ts";

// The probe of the zones on a fake port, and the port over `node:dns` with a DNS server of the fixtures on the loopback
// address. The tests send no query to the internet.

const RESOLVER = "192.0.2.53";

const soa = (primary: string, serial = 7): ZoneAnswer => ({ outcome: "ok", soa: { primary, hostmaster: "hostmaster.example.com.", serial } });
const names = (...list: string[]): ZoneAnswer => ({ outcome: "ok", names: list });
const NODATA: ZoneAnswer = { outcome: "nodata", code: "ENODATA" };

/** The answers of the fake port, by `type name`. An error is a resolver with no answer: the port throws it. A missing key gives NXDOMAIN. */
const ANSWERS: Readonly<Record<string, ZoneAnswer | Error>> = {
  "CNAME www.example.com": NODATA,
  "SOA www.example.com": NODATA,
  "CNAME example.com": NODATA,
  "SOA example.com": soa("NS1.Example.com."),
  "NS example.com": names("ns2.example.net", "ns1.example.com"),
  "CNAME api.example.org": names("edge.cdn.example.net"),
  "SOA api.example.org": { outcome: "nodata", code: "EBADRESP" },
  "SOA example.org": soa("ns.example.org"),
  "NS example.org": names("ns.example.org"),
  "CNAME edge.cdn.example.net": NODATA,
  "SOA edge.cdn.example.net": NODATA,
  "SOA cdn.example.net": soa("a.cdn.example.net", 99),
  "NS cdn.example.net": names("a.cdn.example.net", "b.cdn.example.net"),
  "CNAME broken.example": { outcome: "servfail", code: "ESERVFAIL" },
  "CNAME lame.example": NODATA,
  "SOA lame.example": soa("ns.lame.example"),
  "NS lame.example": { outcome: "timeout", code: "ETIMEOUT" },
  "CNAME lost.example": new Error("The resolver gave no answer."),
  "CNAME loop-a.example": names("loop-b.example"),
  "SOA loop-a.example": soa("ns.loop.example"),
  "NS loop-a.example": names("ns.loop.example"),
  "CNAME loop-b.example": names("loop-a.example"),
  "SOA loop-b.example": soa("ns.loop.example"),
  "NS loop-b.example": names("ns.loop.example"),
};

function fakePort(answers: Readonly<Record<string, ZoneAnswer | Error>> = ANSWERS): { readonly resolve: ZoneResolve; readonly queries: ZoneQuery[] } {
  const queries: ZoneQuery[] = [];
  const resolve: ZoneResolve = (query) => {
    queries.push(query);
    const answer = answers[`${query.type} ${query.name}`];
    if (answer instanceof Error) return Promise.reject(answer);
    return Promise.resolve(answer ?? { outcome: "nxdomain", code: "ENOTFOUND" });
  };
  return { resolve, queries };
}

function runnerWith(resolver = RESOLVER): Runner {
  const grants: Grant[] = [{ kind: "range", cidr: `${resolver}/32`, basis: "named", note: "the resolver" }];
  const scope = scopeOf(grants);
  if (scope.tag === "err") throw new Error(scope.error.join(" "));
  return createRunner({ scope: scope.value, clock: fakeClock(0) });
}

function zonesOf(facts: readonly Fact[]): NameZone[] {
  return facts.flatMap((fact) => (isFactOf(DNS_ZONE, fact) ? [fact.value] : []));
}

async function zones(input: readonly string[], port = fakePort()): Promise<NameZone[]> {
  const outcome = await runnerWith().run(zoneProbe(port.resolve), { names: input, resolver: RESOLVER });
  if (outcome.status !== "done") throw new Error(JSON.stringify(outcome));
  return zonesOf(outcome.facts);
}

describe("the probe of the zones", () => {
  it("finds the zone of a name below its apex, and gives the name servers in order", async () => {
    const port = fakePort();
    expect(await zones(["WWW.Example.com."], port)).toEqual([
      { name: "www.example.com", outcome: "found", zone: "example.com", primary: "ns1.example.com", hostmaster: "hostmaster.example.com", serial: 7, nameservers: ["ns1.example.com", "ns2.example.net"] },
    ]);
    expect(port.queries.map((query) => `${query.type} ${query.name}`)).toEqual(["CNAME www.example.com", "SOA www.example.com", "SOA example.com", "NS example.com"]);
  });

  it("follows an alias to the zone of its target", async () => {
    const found = await zones(["api.example.org"]);
    expect(found.map((zone) => [zone.name, zone.outcome, zone.zone, zone.alias])).toEqual([
      ["api.example.org", "found", "example.org", "edge.cdn.example.net"],
      ["edge.cdn.example.net", "found", "cdn.example.net", undefined],
    ]);
  });

  it("gives the outcome failed with the reason for a failed query, a lost answer and a zone with no name servers", async () => {
    const found = await zones(["broken.example", "lost.example", "lame.example"]);
    expect(found).toEqual([
      { name: "broken.example", outcome: "failed", detail: "The CNAME query of broken.example gave the outcome servfail (ESERVFAIL)." },
      { name: "lost.example", outcome: "failed", detail: "The resolver gave no answer." },
      { name: "lame.example", outcome: "failed", zone: "lame.example", primary: "ns.lame.example", hostmaster: "hostmaster.example.com", serial: 7, detail: "The NS query of lame.example gave the outcome timeout (ETIMEOUT)." },
    ]);
  });

  it("stops at a name that no SOA record covers", async () => {
    expect(await zones(["nothing.invalid"])).toEqual([{ name: "nothing.invalid", outcome: "failed", detail: "No name from nothing.invalid to its last label has an SOA record." }]);
  });

  it("looks up each name one time, also in a loop of aliases", async () => {
    const port = fakePort();
    const found = await zones(["loop-a.example", "loop-b.example", "LOOP-A.example"], port);
    expect(found.map((zone) => zone.name)).toEqual(["loop-a.example", "loop-b.example"]);
    expect(port.queries.filter((query) => query.type === "CNAME").map((query) => query.name)).toEqual(["loop-a.example", "loop-b.example"]);
  });

  it("gives facts that pass the check of the kind, and the parse of the raw output gives the same facts", async () => {
    const probe = zoneProbe(fakePort().resolve);
    const input = { names: ["www.example.com", "api.example.org", "broken.example", "lame.example", "nothing.invalid"], resolver: RESOLVER };
    const outcome = await runnerWith().run(probe, input);
    if (outcome.status !== "done") throw new Error(JSON.stringify(outcome));
    for (const zone of zonesOf(outcome.facts)) expect(DNS_ZONE.check(zone)).toBe(true);
    expect(probe.parse(JSON.parse(JSON.stringify(outcome.raw)) as typeof outcome.raw, input).map((observation) => observation.value)).toEqual(zonesOf(outcome.facts));
  });

  it("refuses a bad name, too many names and a resolver that is not an IP address", () => {
    const probe = zoneProbe(fakePort().resolve);
    expect(() => probe.peers({ names: ["bad name"], resolver: RESOLVER })).toThrow('"bad name" is not a DNS name.');
    expect(() => probe.peers({ names: Array.from({ length: MAX_ZONE_NAMES + 1 }, (_, i) => `n${i}.example`), resolver: RESOLVER })).toThrow(RangeError);
    expect(() => probe.peers({ names: ["example.com"], resolver: "dns.example" })).toThrow(TypeError);
    expect(probe.peers({ names: ["example.com"], resolver: RESOLVER, port: 5353 })).toEqual([target(RESOLVER, 5353)]);
  });

  it("asks for the CNAME record first", () => {
    expect(decideZone("a.example", [])).toEqual({ next: { name: "a.example", type: "CNAME" } });
  });
});

describe("the DNS names of the probe of the zones", () => {
  it("gives a name in lower case with no final dot, and undefined for a text that is not a name", () => {
    expect(zoneName("Mail.Example.COM.")).toBe("mail.example.com");
    expect(zoneName("_dmarc.example.com")).toBe("_dmarc.example.com");
    for (const bad of ["", ".", "a..b", "-a.example", "a-.example", "a b.example", `${"x".repeat(64)}.example`, `${"a.".repeat(127)}a`]) expect(zoneName(bad)).toBeUndefined();
  });
});

describe("the port of zone queries over node:dns", () => {
  const LOCAL = "127.0.0.1";
  const servers: DnsServer[] = [];
  afterEach(async () => {
    for (const server of servers.splice(0)) await server.close();
  });

  async function server(): Promise<DnsServer> {
    const started = await startDnsServer({
      host: LOCAL,
      zone: {
        "example.test": { rcode: 0, soa: { primary: "ns1.example.test", hostmaster: "hostmaster.example.test", serial: 2026113001 }, ns: ["ns1.example.test", "ns2.example.test"] },
        "www.example.test": { rcode: 0, a: ["192.0.2.1"] },
        "alias.example.test": { rcode: 0, cname: "www.example.test" },
      },
    });
    servers.push(started);
    return started;
  }

  it("gives the SOA, NS and CNAME records, and NODATA for a name with no record of the type", async () => {
    const { port } = await server();
    const query = (name: string, type: ZoneQuery["type"]): Promise<ZoneAnswer> => nodeResolveZone({ name, type, resolver: LOCAL, port, timeoutMs: 1000 }, new AbortController().signal);
    expect(await query("example.test", "SOA")).toEqual({ outcome: "ok", soa: { primary: "ns1.example.test", hostmaster: "hostmaster.example.test", serial: 2026113001 } });
    expect(await query("example.test", "NS")).toEqual({ outcome: "ok", names: ["ns1.example.test", "ns2.example.test"] });
    expect(await query("alias.example.test", "CNAME")).toEqual({ outcome: "ok", names: ["www.example.test"] });
    expect(await query("www.example.test", "SOA")).toEqual({ outcome: "nodata", code: "ENODATA" });
    expect(await query("missing.example.test", "NS")).toEqual({ outcome: "nxdomain", code: "ENOTFOUND" });
  });

  it("gives a fact found through the probe and a resolver on the loopback address", async () => {
    const { port } = await server();
    const outcome = await runnerWith(LOCAL).run(zoneProbe(nodeResolveZone), { names: ["alias.example.test"], resolver: LOCAL, port, timeoutMs: 1000 });
    if (outcome.status !== "done") throw new Error(JSON.stringify(outcome));
    expect(zonesOf(outcome.facts).map((zone) => [zone.name, zone.outcome, zone.zone, zone.alias, zone.nameservers])).toEqual([
      ["alias.example.test", "found", "example.test", "www.example.test", ["ns1.example.test", "ns2.example.test"]],
      ["www.example.test", "found", "example.test", undefined, ["ns1.example.test", "ns2.example.test"]],
    ]);
  });
});
