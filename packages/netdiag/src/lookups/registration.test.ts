import { fakeClock } from "@mark1russell7/algebra/clock";
import { describe, expect, it } from "vitest";
import { DNS_REGISTRATION, createRunner, isFactOf, registrationGrants, scopeOf, target, type DomainRegistration, type Fact, type Runner } from "../index.ts";
import type { RdapGet, RdapReply, RdapRequest } from "./exchange.ts";
import { RDAP_DNS_BOOTSTRAP, dnsServiceFor, domainQuery, readDnsBootstrap, readDomain } from "./rdap.ts";
import { MAX_REGISTRATION_NAMES, registrationProbe, type RegistrationInput } from "./registration.ts";

// The probe of the registrations on a fake port. Each answer of a registry is a fixture of this file, so the tests send no request.

const BOOTSTRAP = JSON.stringify({
  version: "1.0",
  publication: "2026-11-20T23:00:03Z",
  services: [
    [["com"], ["http://rdap.verisign.com/com/v1/", "https://rdap.verisign.com/com/v1/"]],
    [["gov"], ["https://rdap.nic.gov/rdap/"]],
    [["co.example"], ["https://rdap.sub.example/"]],
    [["example"], ["https://rdap.example/"]],
    [["test"], ["https://rdap.other.test/"]],
    [["insecure"], ["http://rdap.insecure/"]],
  ],
});

/** An RDAP object of a domain at a registry: the registrar has an IANA Registrar ID, and the dates are events. */
const EXAMPLE_COM = JSON.stringify({
  objectClassName: "domain",
  ldhName: "EXAMPLE.COM",
  status: ["client delete prohibited", "client transfer prohibited", "client transfer prohibited"],
  nameservers: [{ objectClassName: "nameserver", ldhName: "B.IANA-SERVERS.NET" }, { objectClassName: "nameserver", ldhName: "A.IANA-SERVERS.NET." }],
  events: [
    { eventAction: "registration", eventDate: "1995-08-14T04:00:00Z" },
    { eventAction: "expiration", eventDate: "2027-08-13T04:00:00Z" },
    { eventAction: "last update of RDAP database", eventDate: "not a date" },
  ],
  entities: [
    {
      objectClassName: "entity",
      roles: ["registrar"],
      publicIds: [{ type: "IANA Registrar ID", identifier: "376" }],
      vcardArray: ["vcard", [["version", {}, "text", "4.0"], ["fn", {}, "text", "RESERVED-Internet Assigned Numbers Authority"]]],
    },
  ],
});

const WEATHER_GOV = JSON.stringify({ objectClassName: "domain", ldhName: "weather.gov", entities: [{ roles: ["registrar"], publicIds: [{ type: "IANA Registrar ID", identifier: 9999 }], vcardArray: ["vcard", [["fn", {}, "text", "Example Registrar"]]] }] });

const json = (body: string): RdapReply => ({ status: 200, headers: { "content-type": "application/rdap+json" }, body });
const missing: RdapReply = { status: 404, headers: {}, body: '{"errorCode":404}' };
const redirect = (location: string): RdapReply => ({ status: 301, headers: { Location: location }, body: "" });

/** The answers of the fake port, by URL. An error is a registry with no answer: the port throws it. Each other URL gives 404. */
const ANSWERS: Readonly<Record<string, RdapReply | Error>> = {
  [RDAP_DNS_BOOTSTRAP]: json(BOOTSTRAP),
  "https://rdap.verisign.com/com/v1/domain/example.com": json(EXAMPLE_COM),
  "https://rdap.nic.gov/rdap/domain/weather.gov": json(WEATHER_GOV),
  "https://rdap.example/domain/moved.example": redirect("https://rdap.nic.gov/rdap/domain/weather.gov"),
  "https://rdap.example/domain/away.example": redirect("https://rdap.elsewhere.example/domain/away.example"),
  "https://rdap.example/domain/loop.example": redirect("https://rdap.example/domain/loop.example"),
  "https://rdap.example/domain/down.example": new Error("The registry gave no answer."),
  "https://rdap.example/domain/teapot.example": { status: 418, headers: {}, body: "" },
  "https://rdap.example/domain/bad.example": json('{"objectClassName":"entity"}'),
  "https://rdap.sub.example/domain/shop.co.example": json(JSON.stringify({ objectClassName: "domain", ldhName: "shop.co.example" })),
};

function fakePort(answers: Readonly<Record<string, RdapReply | Error>> = ANSWERS): { readonly get: RdapGet; readonly requests: RdapRequest[] } {
  const requests: RdapRequest[] = [];
  const get: RdapGet = (request) => {
    requests.push(request);
    const answer = answers[request.url];
    if (answer instanceof Error) return Promise.reject(answer);
    return Promise.resolve(answer ?? missing);
  };
  return { get, requests };
}

const REGISTRIES = ["rdap.verisign.com", "rdap.nic.gov", "rdap.example", "rdap.sub.example"];

function runner(): Runner {
  const scope = scopeOf(registrationGrants("a test", REGISTRIES));
  if (scope.tag === "err") throw new Error(scope.error.join(" "));
  return createRunner({ scope: scope.value, clock: fakeClock(0) });
}

function registrationsOf(facts: readonly Fact[]): DomainRegistration[] {
  return facts.flatMap((fact) => (isFactOf(DNS_REGISTRATION, fact) ? [fact.value] : []));
}

async function registrations(names: readonly string[], port = fakePort()): Promise<DomainRegistration[]> {
  const outcome = await runner().run(registrationProbe(port.get), { names, registries: REGISTRIES });
  if (outcome.status !== "done") throw new Error(JSON.stringify(outcome));
  return registrationsOf(outcome.facts);
}

describe("the probe of the registrations", () => {
  it("finds the registered domain from the shortest name, and gives the registrar and the dates", async () => {
    const port = fakePort();
    expect(await registrations(["WWW.Example.com."], port)).toEqual([
      {
        name: "www.example.com",
        outcome: "found",
        domain: "example.com",
        registry: "rdap.verisign.com",
        registrar: "RESERVED-Internet Assigned Numbers Authority",
        registrarId: "376",
        registered: "1995-08-14T04:00:00Z",
        expires: "2027-08-13T04:00:00Z",
        nameservers: ["a.iana-servers.net", "b.iana-servers.net"],
        status: ["client delete prohibited", "client transfer prohibited"],
      },
    ]);
    expect(port.requests.map((request) => request.url)).toEqual([RDAP_DNS_BOOTSTRAP, "https://rdap.verisign.com/com/v1/domain/example.com"]);
  });

  it("sends each request one time for names of the same domain", async () => {
    const port = fakePort();
    const found = await registrations(["api.weather.gov", "www.weather.gov", "weather.gov"], port);
    expect(found.map((registration) => [registration.name, registration.domain, registration.registrarId])).toEqual([
      ["api.weather.gov", "weather.gov", "9999"],
      ["www.weather.gov", "weather.gov", "9999"],
      ["weather.gov", "weather.gov", "9999"],
    ]);
    expect(port.requests).toHaveLength(2);
  });

  it("uses the longest entry of the bootstrap, and goes to a longer name after a 404", async () => {
    const port = fakePort();
    expect((await registrations(["a.shop.co.example"], port))[0]).toEqual({ name: "a.shop.co.example", outcome: "found", domain: "shop.co.example", registry: "rdap.sub.example" });
    expect(port.requests.map((request) => request.url).slice(1)).toEqual(["https://rdap.sub.example/domain/shop.co.example"]);
  });

  it("gives unregistered when the registry knows no name below the top-level domain", async () => {
    const port = fakePort();
    expect(await registrations(["a.nothing.example"], port)).toEqual([{ name: "a.nothing.example", outcome: "unregistered", registry: "rdap.example" }]);
    expect(port.requests.map((request) => request.url).slice(1)).toEqual(["https://rdap.example/domain/nothing.example", "https://rdap.example/domain/a.nothing.example"]);
  });

  it("gives unlisted with no request for a top-level domain with no permitted server with https", async () => {
    const port = fakePort();
    expect(await registrations(["a.eu", "a.insecure", "a.test"], port)).toEqual([
      { name: "a.eu", outcome: "unlisted", detail: "The bootstrap of IANA gives no RDAP server for the top-level domain eu." },
      { name: "a.insecure", outcome: "unlisted", detail: "The RDAP server of insecure has no URL with https." },
      { name: "a.test", outcome: "unlisted", detail: "The registry rdap.other.test of test is not in the permitted registries." },
    ]);
    expect(port.requests).toHaveLength(1);
  });

  it("follows a redirect to a permitted registry, and stops at other redirects and failures", async () => {
    const found = await registrations(["moved.example", "away.example", "loop.example", "down.example", "teapot.example", "bad.example", "example"]);
    expect(found).toEqual([
      expect.objectContaining({ name: "moved.example", outcome: "found", domain: "weather.gov", registry: "rdap.nic.gov" }),
      { name: "away.example", outcome: "failed", registry: "rdap.example", detail: "rdap.example sent the lookup to a place that is not a permitted registry: https://rdap.elsewhere.example/domain/away.example." },
      { name: "loop.example", outcome: "failed", registry: "rdap.example", detail: "rdap.example gave more than 2 redirects for loop.example." },
      { name: "down.example", outcome: "failed", registry: "rdap.example", detail: "The registry gave no answer." },
      { name: "teapot.example", outcome: "failed", registry: "rdap.example", detail: "rdap.example gave the status 418." },
      { name: "bad.example", outcome: "failed", registry: "rdap.example", detail: 'The body is not an RDAP object of the class "domain".' },
      { name: "example", outcome: "failed", detail: "example is a top-level domain of the bootstrap, not a registered domain." },
    ]);
  });

  it("gives the outcome failed for each name when the bootstrap fails", async () => {
    const port = fakePort({ [RDAP_DNS_BOOTSTRAP]: { status: 503, headers: {}, body: "" } });
    expect(await registrations(["example.com"], port)).toEqual([{ name: "example.com", outcome: "failed", detail: "The bootstrap of IANA for the domain names gave the status 503." }]);
  });

  it("gives facts that pass the check of the kind, and the parse of the raw output gives the same facts", async () => {
    const probe = registrationProbe(fakePort().get);
    const input: RegistrationInput = { names: ["www.example.com", "api.weather.gov", "a.eu", "away.example", "a.nothing.example", "moved.example"], registries: REGISTRIES };
    const outcome = await runner().run(probe, input);
    if (outcome.status !== "done") throw new Error(JSON.stringify(outcome));
    for (const registration of registrationsOf(outcome.facts)) expect(DNS_REGISTRATION.check(registration)).toBe(true);
    expect(probe.parse(JSON.parse(JSON.stringify(outcome.raw)) as typeof outcome.raw, input).map((observation) => observation.value)).toEqual(registrationsOf(outcome.facts));
  });

  it("sends no request for no names, and refuses bad input", async () => {
    const port = fakePort();
    expect(await registrations([], port)).toEqual([]);
    expect(port.requests).toEqual([]);
    const probe = registrationProbe(port.get);
    expect(() => probe.peers({ names: ["bad name"] })).toThrow('"bad name" is not a DNS name.');
    expect(() => probe.peers({ names: Array.from({ length: MAX_REGISTRATION_NAMES + 1 }, (_, i) => `n${i}.example`) })).toThrow(RangeError);
    expect(probe.peers({ names: ["example.com"], registries: ["RDAP.Example"] })).toEqual([target("data.iana.org", 443), target("rdap.example", 443)]);
    expect(() => registrationProbe(port.get, { maxRedirects: -1 })).toThrow(RangeError);
  });
});

describe("the readers of RDAP for domains", () => {
  it("reads the bootstrap, and refuses a file of another form", () => {
    const bootstrap = readDnsBootstrap(BOOTSTRAP);
    if (bootstrap.tag === "err") throw new Error(bootstrap.error);
    expect(bootstrap.value.publication).toBe("2026-11-20T23:00:03Z");
    expect(dnsServiceFor(bootstrap.value, "a.co.example")?.entry).toBe("co.example");
    expect(dnsServiceFor(bootstrap.value, "a.xco.example")?.entry).toBe("example");
    expect(dnsServiceFor(bootstrap.value, "a.org")).toBeUndefined();
    expect(readDnsBootstrap("[]").tag).toBe("err");
    expect(readDnsBootstrap('{"services":[["com"]]}').tag).toBe("err");
  });

  it("gives the URL of the query of a domain under a base URL with or without a final slash", () => {
    expect(domainQuery(new URL("https://rdap.example/rdap"), "a.example").href).toBe("https://rdap.example/rdap/domain/a.example");
    expect(domainQuery(new URL("https://rdap.example/"), "a.example").href).toBe("https://rdap.example/domain/a.example");
  });

  it("reads a domain with no optional fields, and refuses a domain with no valid name", () => {
    expect(readDomain(JSON.stringify({ objectClassName: "domain", ldhName: "a.example." }))).toEqual({ tag: "ok", value: { domain: "a.example", registrar: undefined, registrarId: undefined, registered: undefined, expires: undefined, nameservers: [], status: [] } });
    expect(readDomain(JSON.stringify({ objectClassName: "domain", ldhName: "not a name" })).tag).toBe("err");
    expect(readDomain("not json").tag).toBe("err");
  });
});
