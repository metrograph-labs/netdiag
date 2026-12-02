import { createServer as createTlsServer } from "node:tls";
import { realClock } from "@mark1russell7/algebra/clock";
import { authority, listen, type Pems } from "@netdiag/fixtures";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { DNS_REGISTRATION, DNS_ZONE, type DomainRegistration, type NameZone } from "./kinds.ts";
import { observe, type Fact } from "./fact.ts";
import type { RdapGet } from "./lookups/owner.ts";
import { registrationProbe, type RegistrationInput, type RegistrationRaw } from "./lookups/registration.ts";
import type { ZoneAnswer, ZoneResolve } from "./lookups/zone.ts";
import type { WhoisQuery } from "./lookups/whois.ts";
import { lookupNames, nameRecords, type NamesOptions } from "./names.ts";
import { DNS_PROBE, type DnsInput, type DnsRaw } from "./probes/native.ts";
import type { Probe } from "./probe.ts";
import { target } from "./target.ts";

// The lookup of names on fake ports of DNS and RDAP, and a TLS server on the loopback address. The tests send no packet to the internet.

const LOCAL = "127.0.0.1";
const RESOLVER = "192.0.2.53";
const ROOT_ORG = "netdiag test authority";

const soa = (primary: string): ZoneAnswer => ({ outcome: "ok", soa: { primary, hostmaster: "hostmaster.example.com.", serial: 7 } });
const names = (...list: string[]): ZoneAnswer => ({ outcome: "ok", names: list });
const NODATA: ZoneAnswer = { outcome: "nodata", code: "ENODATA" };

/** The answers of the fake port of the zones, by `type name`. A missing key gives NXDOMAIN. */
const ZONES: Readonly<Record<string, ZoneAnswer>> = {
  "CNAME www.example.com": NODATA,
  "SOA www.example.com": NODATA,
  "SOA example.com": soa("ns1.example.com"),
  "NS example.com": names("ns1.example.com", "ns2.example.net"),
  "CNAME api.example.org": names("edge.cdn.example.net"),
  "SOA api.example.org": NODATA,
  "SOA example.org": soa("ns.example.org"),
  "NS example.org": names("ns.example.org"),
  "CNAME edge.cdn.example.net": NODATA,
  "SOA edge.cdn.example.net": NODATA,
  "SOA cdn.example.net": soa("a.cdn.example.net"),
  "NS cdn.example.net": names("a.cdn.example.net", "b.cdn.example.net"),
  "CNAME broken.example": { outcome: "servfail", code: "ESERVFAIL" },
  "CNAME www.example.edu": NODATA,
  "SOA www.example.edu": NODATA,
  "SOA example.edu": soa("ns-1.example.edu"),
  "NS example.edu": names("ns-1.example.edu"),
};

const resolveZone: ZoneResolve = (query) => Promise.resolve(ZONES[`${query.type} ${query.name}`] ?? { outcome: "nxdomain", code: "ENOTFOUND" });

/** The registrations of the fake probe, by the name of the zone. */
const REGISTRATIONS: Readonly<Record<string, DomainRegistration>> = {
  "example.com": { name: "example.com", outcome: "found", domain: "example.com", registry: "rdap.verisign.com", registrar: "Registrar A", registrarId: "1" },
  "example.org": { name: "example.org", outcome: "found", domain: "example.org", registry: "rdap.publicinterestregistry.org", registrar: "Registrar B", registrarId: "2" },
  "cdn.example.net": { name: "cdn.example.net", outcome: "failed", detail: "The registry gave the status 503." },
};

const noRdap: RdapGet = () => Promise.reject(new Error("The test sends no request to RDAP."));

/** The probe of the registrations with the peers of the real probe, and a parse that gives the registrations of the table. */
function registrations(asked: string[][]): Probe<RegistrationInput, RegistrationRaw> {
  return {
    ...registrationProbe(noRdap),
    run: (input) => {
      asked.push([...input.names]);
      return Promise.resolve({ exchanges: [] });
    },
    parse: (_raw, input) => input.names.map((name) => observe(DNS_REGISTRATION, target(name), REGISTRATIONS[name] ?? { name, outcome: "unlisted", detail: "No registry of the test has it." })),
  };
}

/** The DNS probe with the parse of the real probe: only api.example.org has an address. */
const dns: Probe<DnsInput, DnsRaw> = {
  ...DNS_PROBE,
  available: () => Promise.resolve({ available: true }),
  run: (input) => {
    const base = { name: input.name, record: input.record ?? "A", resolver: `${input.resolver}:53`, start: 0, end: 4 };
    if (input.name === "api.example.org" && base.record === "A") return Promise.resolve({ ...base, outcome: "ok" as const, addresses: [LOCAL] });
    return Promise.resolve({ ...base, outcome: "nodata" as const, addresses: [] });
  },
};

let ca: Awaited<ReturnType<typeof authority>>;
let leaf: Pems;
const closers: (() => Promise<void> | void)[] = [];

beforeAll(async () => {
  ca = await authority("netdiag test root", ROOT_ORG);
  leaf = await ca.issue(["localhost", LOCAL]);
}, 60_000);

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

async function tlsPort(): Promise<number> {
  const server = createTlsServer({ key: leaf.key, cert: leaf.cert }, (socket) => socket.on("error", () => undefined));
  server.on("tlsClientError", () => undefined);
  const listening = await listen(server, LOCAL);
  closers.push(() => listening.close());
  return listening.port;
}

function options(more: Partial<NamesOptions> = {}): NamesOptions {
  return { clock: realClock, resolveZone, rdap: noRdap, tls: { roots: [ca.cert] }, probes: { dns, registration: registrations([]) }, ...more };
}

describe("the lookup of names", () => {
  it("gives the zones of each name and of its aliases, the registrar of each zone and the root CA of the certificate", async () => {
    const asked: string[][] = [];
    const port = await tlsPort();
    const report = await lookupNames(
      { names: ["API.example.org.", "www.example.com", "broken.example"], resolver: { address: RESOLVER }, tlsPort: port },
      options({ probes: { dns, registration: registrations(asked) } }),
    );
    expect(asked).toEqual([["example.org", "cdn.example.net", "example.com"]]);
    const [api, www, broken] = report.names;
    expect(api).toMatchObject({
      name: "api.example.org",
      chain: ["api.example.org", "edge.cdn.example.net"],
      zones: [
        { zone: "example.org", holds: "api.example.org", nameservers: ["ns.example.org"], registration: { registrar: "Registrar B" } },
        { zone: "cdn.example.net", holds: "edge.cdn.example.net", nameservers: ["a.cdn.example.net", "b.cdn.example.net"], registration: { outcome: "failed" } },
      ],
      certificate: { address: LOCAL, rootOrganization: ROOT_ORG, issuerOrganization: ROOT_ORG, trust: "private" },
      problems: ["The registration of cdn.example.net is not known: The registry gave the status 503."],
    });
    expect(www).toMatchObject({ chain: ["www.example.com"], zones: [{ zone: "example.com", registration: { registrar: "Registrar A" } }], problems: [] });
    expect(www?.certificate).toBeUndefined();
    expect(broken?.zones).toEqual([]);
    expect(broken?.problems[0]).toMatch(/^The zone of broken\.example is not known: The CNAME query/);
    expect(report.problems).toEqual([
      "The DNS queries of www.example.com gave no address, so the lookup sent no TLS handshake to it.",
      "The DNS queries of broken.example gave no address, so the lookup sent no TLS handshake to it.",
    ]);
  });

  it("asks no registry without the port of RDAP, and sends no handshake with tls false", async () => {
    const report = await lookupNames({ names: ["www.example.com"], resolver: { address: RESOLVER } }, { clock: realClock, resolveZone, tls: false, probes: { dns } });
    expect(report.names[0]?.zones).toEqual([{ zone: "example.com", holds: "www.example.com", nameservers: ["ns1.example.com", "ns2.example.net"] }]);
    expect(report.facts.every((fact) => fact.kind === "dns.zone")).toBe(true);
    expect(report.problems).toEqual([]);
  });

  it("refuses a name that is not a DNS name and a resolver that is not an IP address before the first probe", async () => {
    await expect(lookupNames({ names: ["not a name"], resolver: { address: RESOLVER } }, options())).rejects.toThrow(TypeError);
    await expect(lookupNames({ names: ["example.com"], resolver: { address: "resolver.example" } }, options())).rejects.toThrow(TypeError);
  });
});

describe("the registrar of a zone with no RDAP server", () => {
  /** The answers of the fake port of WHOIS, by `host query`: IANA names the server of `edu`, and that server has example.edu. */
  const ANSWERS: Readonly<Record<string, string>> = {
    "whois.iana.org edu": ["domain:       EDU", "", "whois:        whois.educause.edu", ""].join("\n"),
    "whois.educause.edu example.edu": ["Domain Name: EXAMPLE.EDU", "", "Name Servers:", "\tNS-1.EXAMPLE.EDU", "", "Domain expires:             31-Jul-2027", ""].join("\n"),
  };

  it("asks WHOIS only for the zones that RDAP has not listed, and the WHOIS fact gives the registrar", async () => {
    const queries: string[] = [];
    const whois: WhoisQuery = (request) => {
      queries.push(`${request.host} ${request.query}`);
      const answer = ANSWERS[`${request.host} ${request.query}`];
      return answer === undefined ? Promise.reject(new Error("The test has no answer.")) : Promise.resolve(answer);
    };
    const report = await lookupNames({ names: ["www.example.edu", "www.example.com"], resolver: { address: RESOLVER } }, options({ tls: false, whois }));
    expect(queries).toEqual(["whois.iana.org edu", "whois.educause.edu example.edu"]);
    const [edu, com] = report.names;
    expect(edu?.zones).toMatchObject([{ zone: "example.edu", registration: { outcome: "found", registrar: "EDUCAUSE" } }]);
    expect(edu?.problems).toEqual([]);
    expect(com?.zones).toMatchObject([{ zone: "example.com", registration: { registrar: "Registrar A" } }]);
    const sources = report.facts.filter((fact) => fact.kind === DNS_REGISTRATION.kind).map((fact) => `${fact.subject.host} ${fact.source.probe}`);
    expect(sources).toEqual(["example.edu rdap.registration", "example.com rdap.registration", "example.edu whois.registration"]);
  });
});

describe("the records of names", () => {
  const zoneFact = (value: NameZone, id: string): Fact<NameZone> => ({ id, kind: DNS_ZONE.kind, layer: DNS_ZONE.layer, subject: target(value.name), time: { start: 0, end: 1 }, source: { probe: "dns.zone", version: "1" }, value });

  it("stops at an alias that it has seen, and names a name with no zone fact", () => {
    const facts = [
      zoneFact({ name: "a.example", outcome: "found", zone: "example", primary: "ns.example", nameservers: ["ns.example"], alias: "b.example" }, "1"),
      zoneFact({ name: "b.example", outcome: "found", zone: "example", primary: "ns.example", nameservers: ["ns.example"], alias: "a.example" }, "2"),
    ];
    const [loop, none] = nameRecords(["a.example", "c.example"], facts);
    expect(loop).toEqual({ name: "a.example", chain: ["a.example", "b.example"], zones: [{ zone: "example", holds: "a.example", nameservers: ["ns.example"] }], problems: [] });
    expect(none).toEqual({ name: "c.example", chain: ["c.example"], zones: [], problems: ["The lookup has no zone of c.example."] });
  });
});
