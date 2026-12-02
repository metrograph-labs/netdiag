import { fakeClock } from "@mark1russell7/algebra/clock";
import { describe, expect, it } from "vitest";
import { DNS_REGISTRATION, createRunner, isFactOf, scopeOf, whoisGrants, type DomainRegistration, type Fact, type Runner } from "../index.ts";
import { WHOIS_IANA, readWhois, whoisProbe, whoisServerOf, type WhoisQuery, type WhoisRequest } from "./whois.ts";

// The WHOIS probe on a fake port. Each answer of a server is a short fixture in the form of a real server, with
// example names and no contact data. The tests send no query.

const iana = (tld: string, server?: string): string =>
  ["% IANA WHOIS server", "", `domain:       ${tld.toUpperCase()}`, "", ...(server === undefined ? [] : [`whois:        ${server}`]), "", "status:       ACTIVE", ""].join("\n");

/** The form of the registry of `edu`: the values of a field are on the next indented lines, and the answer names no registrar. */
const EXAMPLE_EDU = [
  "This Registry database contains ONLY .EDU domains.",
  "-------------------------------------------------------------",
  "",
  "Domain Name: EXAMPLE.EDU",
  "",
  "Registrant:",
  "\tExample University",
  "\t1 Main Street",
  "",
  "Name Servers:",
  "\tNS-1.EXAMPLE.EDU",
  "\tNS-2.EXAMPLE.EDU",
  "",
  "Domain record activated:    22-Jun-1987",
  "Domain record last updated: 05-Nov-2026",
  "Domain expires:             31-Jul-2027",
  "",
].join("\n");

const ABSENT_EDU = ["Domain Name: absent.edu", "", "The domain name you requested was not found in our database.", ""].join("\n");

/** The form of the registry of `eu`: the registrar is a block with a line `Name:`. */
const EXAMPLE_EU = [
  "% The WHOIS service is provided for information purposes only.",
  "%",
  "% WHOIS example.eu",
  "Domain: example.eu",
  "Script: LATIN",
  "",
  "Registrant:",
  "        NOT DISCLOSED!",
  "",
  "Technical:",
  "        Organisation: Example Host",
  "",
  "Registrar:",
  "        Name: Example Registrar SAS",
  "        Website: https://registrar.example",
  "",
  "Name servers:",
  "        ns1.example.org",
  "        ns2.example.org",
  "",
].join("\n");

/** The common form of the registries of ICANN: each value is on the line of its field. */
const EXAMPLE_COM = [
  "   Domain Name: EXAMPLE.COM",
  "   Registrar: Example Registrar, Inc.",
  "   Creation Date: 1995-08-14T04:00:00Z",
  "   Registry Expiry Date: 2027-08-13T04:00:00Z",
  "   Name Server: A.IANA-SERVERS.NET",
  "   Name Server: B.IANA-SERVERS.NET.",
  ">>> Last update of WHOIS database: 2026-12-02T06:32:49Z <<<",
  "",
].join("\n");

const SERVERS = ["whois.educause.edu", "whois.eu"];

/** The answers of the fake port, by host and query. An error is a server with no answer: the port throws it. */
const ANSWERS: Readonly<Record<string, string | Error>> = {
  [`${WHOIS_IANA} edu`]: iana("edu", "whois.educause.edu"),
  [`${WHOIS_IANA} eu`]: iana("eu", "whois.eu"),
  [`${WHOIS_IANA} test`]: iana("test"),
  [`${WHOIS_IANA} other`]: iana("other", "whois.other.example"),
  "whois.educause.edu example.edu": EXAMPLE_EDU,
  "whois.educause.edu absent.edu": ABSENT_EDU,
  "whois.educause.edu a.absent.edu": ABSENT_EDU,
  "whois.educause.edu down.edu": new Error("The connection was reset."),
  "whois.educause.edu busy.edu": "Too many queries. Try again later.\n",
  "whois.eu example.eu": EXAMPLE_EU,
};

function fakePort(answers: Readonly<Record<string, string | Error>> = ANSWERS): { readonly query: WhoisQuery; readonly requests: WhoisRequest[] } {
  const requests: WhoisRequest[] = [];
  const query: WhoisQuery = (request) => {
    requests.push(request);
    const answer = answers[`${request.host} ${request.query}`];
    if (answer === undefined) return Promise.reject(new Error(`The test has no answer for ${request.host} ${request.query}.`));
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  };
  return { query, requests };
}

function runner(): Runner {
  const scope = scopeOf(whoisGrants("a test", SERVERS));
  if (scope.tag === "err") throw new Error(scope.error.join(" "));
  return createRunner({ scope: scope.value, clock: fakeClock(0) });
}

function registrationsOf(facts: readonly Fact[]): DomainRegistration[] {
  return facts.flatMap((fact) => (isFactOf(DNS_REGISTRATION, fact) ? [fact.value] : []));
}

async function registrations(names: readonly string[], port = fakePort(), maxReply?: number): Promise<DomainRegistration[]> {
  const outcome = await runner().run(whoisProbe(port.query, { maxReply }), { names, servers: SERVERS });
  if (outcome.status !== "done") throw new Error(JSON.stringify(outcome));
  return registrationsOf(outcome.facts);
}

describe("the reader of WHOIS", () => {
  it("gives the server of a top-level domain from the field whois or refer of IANA", () => {
    expect(whoisServerOf(iana("edu", "WHOIS.EDUCAUSE.EDU."))).toBe("whois.educause.edu");
    expect(whoisServerOf("refer:        whois.example\n")).toBe("whois.example");
    expect(whoisServerOf(iana("test"))).toBeUndefined();
    expect(whoisServerOf("whois:        not a host\n")).toBeUndefined();
  });

  it("reads the common form of ICANN, with each value on its line", () => {
    expect(readWhois(EXAMPLE_COM, "whois.verisign-grs.com")).toEqual({
      kind: "record",
      record: {
        domain: "example.com",
        registrar: "Example Registrar, Inc.",
        registered: "1995-08-14T04:00:00Z",
        expires: "2027-08-13T04:00:00Z",
        nameservers: ["a.iana-servers.net", "b.iana-servers.net"],
      },
    });
  });

  it("reads the values of a field on the next indented lines, and the name of a registrar block", () => {
    expect(readWhois(EXAMPLE_EU, "whois.eu")).toEqual({ kind: "record", record: { domain: "example.eu", registrar: "Example Registrar SAS", nameservers: ["ns1.example.org", "ns2.example.org"] } });
  });

  it("gives the sole registrar of a registry whose answers name no registrar", () => {
    expect(readWhois(EXAMPLE_EDU, "WHOIS.EDUCAUSE.EDU")).toEqual({
      kind: "record",
      record: { domain: "example.edu", registrar: "EDUCAUSE", registered: "22-Jun-1987", expires: "31-Jul-2027", nameservers: ["ns-1.example.edu", "ns-2.example.edu"] },
    });
    expect(readWhois(EXAMPLE_EDU, "whois.other.example")).toMatchObject({ kind: "record", record: { domain: "example.edu" } });
    expect(readWhois(EXAMPLE_EDU, "whois.other.example")).not.toHaveProperty("record.registrar");
  });

  it("gives absent for an answer that tells that the name is not found, also with a domain field", () => {
    expect(readWhois(ABSENT_EDU, "whois.educause.edu")).toEqual({ kind: "absent" });
    expect(readWhois("Domain: free.eu\nStatus: AVAILABLE\n", "whois.eu")).toEqual({ kind: "absent" });
    expect(readWhois("No match for \"NONE.COM\".\n", "whois.verisign-grs.com")).toEqual({ kind: "absent" });
  });

  it("keeps a record that has a registrar or a name server, also with the words not found in it", () => {
    const text = `${EXAMPLE_COM}Report a problem if the data is not found to be correct.\n`;
    expect(readWhois(text, "whois.verisign-grs.com")).toMatchObject({ kind: "record", record: { registrar: "Example Registrar, Inc." } });
  });

  it("gives unknown for an answer with no record and no clear absence, and skips the comment lines", () => {
    expect(readWhois("Too many queries. Try again later.\n", "whois.eu")).toEqual({ kind: "unknown" });
    expect(readWhois("% Domain: not.a.record\n% The domain is not found.\n", "whois.eu")).toEqual({ kind: "unknown" });
  });

  // The inputs of the class "slow regular expression": long runs of spaces and tabs around a colon. A reader with two
  // groups that can match the same spaces takes a time that grows as the square of the run, far past the test limit.
  it("reads long runs of spaces and tabs around a colon in a time that is linear in their length", () => {
    const run = 150_000;
    const spaces = " ".repeat(run);
    const tabs = "\t".repeat(run);
    expect(readWhois(`A${spaces}\nA:${tabs}\n${"\n".repeat(run)}Status:${tabs}x\n`, "whois.eu")).toEqual({ kind: "unknown" });
    expect(readWhois(`Domain${spaces}:${tabs}example.eu${tabs}\nRegistrar:\n  name:${tabs}\n  Name:${tabs}Example SAS${tabs}\n`, "whois.eu")).toEqual({
      kind: "record",
      record: { domain: "example.eu", registrar: "Example SAS", nameservers: [] },
    });
  });
});

describe("the WHOIS probe", () => {
  it("asks IANA for the server, then the registry for the shortest name below the top-level domain", async () => {
    const port = fakePort();
    expect(await registrations(["WWW.Example.EDU."], port)).toEqual([
      {
        name: "www.example.edu",
        outcome: "found",
        domain: "example.edu",
        registry: "whois.educause.edu",
        registrar: "EDUCAUSE",
        registered: "22-Jun-1987",
        expires: "31-Jul-2027",
        nameservers: ["ns-1.example.edu", "ns-2.example.edu"],
      },
    ]);
    expect(port.requests).toEqual([
      { host: WHOIS_IANA, query: "edu", what: "the WHOIS server of the top-level domain edu" },
      { host: "whois.educause.edu", query: "example.edu", what: "the registration of example.edu" },
    ]);
  });

  it("asks IANA one time for each top-level domain, and sends each query one time", async () => {
    const port = fakePort();
    const found = await registrations(["a.example.edu", "b.example.edu", "x.y.example.eu"], port);
    expect(found.map((registration) => [registration.name, registration.domain, registration.registrar])).toEqual([
      ["a.example.edu", "example.edu", "EDUCAUSE"],
      ["b.example.edu", "example.edu", "EDUCAUSE"],
      ["x.y.example.eu", "example.eu", "Example Registrar SAS"],
    ]);
    expect(port.requests.map((request) => `${request.host} ${request.query}`)).toEqual([`${WHOIS_IANA} edu`, "whois.educause.edu example.edu", `${WHOIS_IANA} eu`, "whois.eu example.eu"]);
  });

  it("goes to a longer name after an absence, and gives unregistered when the registry knows no name", async () => {
    const port = fakePort();
    expect(await registrations(["a.absent.edu"], port)).toEqual([{ name: "a.absent.edu", outcome: "unregistered", registry: "whois.educause.edu" }]);
    expect(port.requests.map((request) => request.query)).toEqual(["edu", "absent.edu", "a.absent.edu"]);
  });

  it("gives unlisted with no query to a registry when IANA names no server or a server that is not permitted", async () => {
    const port = fakePort();
    expect(await registrations(["a.test", "a.other"], port)).toEqual([
      { name: "a.test", outcome: "unlisted", detail: "IANA gives no WHOIS server for the top-level domain test." },
      { name: "a.other", outcome: "unlisted", detail: "The WHOIS server whois.other.example of the top-level domain other is not in the permitted servers." },
    ]);
    expect(port.requests.map((request) => request.host)).toEqual([WHOIS_IANA, WHOIS_IANA]);
  });

  it("gives failed for a server with no answer, an answer with no record and an answer that is too long", async () => {
    expect(await registrations(["down.edu", "busy.edu"])).toEqual([
      { name: "down.edu", outcome: "failed", registry: "whois.educause.edu", detail: "The connection was reset." },
      { name: "busy.edu", outcome: "failed", registry: "whois.educause.edu", detail: "whois.educause.edu gave an answer with no record of a domain for busy.edu." },
    ]);
    const long = await registrations(["example.edu"], fakePort(), 200);
    expect(long).toEqual([{ name: "example.edu", outcome: "failed", registry: "whois.educause.edu", detail: `The answer has ${EXAMPLE_EDU.length} code units, more than the limit of 200.` }]);
    const silent = await registrations(["a.example.edu"], fakePort({}));
    expect(silent).toEqual([{ name: "a.example.edu", outcome: "failed", detail: `${WHOIS_IANA} gave no answer for the top-level domain edu: The test has no answer for ${WHOIS_IANA} edu.` }]);
  });

  it("names the WHOIS server of IANA and each permitted server on port 43 as its peers, and checks its input", () => {
    const probe = whoisProbe(fakePort().query);
    expect(probe.peers({ names: ["example.edu"], servers: SERVERS }).map((peer) => `${peer.host}:${String(peer.port)}`)).toEqual([`${WHOIS_IANA}:43`, "whois.educause.edu:43", "whois.eu:43"]);
    expect(() => probe.peers({ names: ["not a name"] })).toThrow(TypeError);
    expect(() => probe.peers({ names: Array.from({ length: 65 }, (_, index) => `n${String(index)}.edu`) })).toThrow(RangeError);
    expect(() => whoisProbe(fakePort().query, { maxReply: 0 })).toThrow(RangeError);
  });

  it("gives the same facts again from its raw output", async () => {
    const probe = whoisProbe(fakePort().query);
    const input = { names: ["www.example.edu", "a.absent.edu", "a.test"], servers: SERVERS };
    const raw = await probe.run(input, { signal: new AbortController().signal, clock: fakeClock(0) });
    expect(probe.parse(raw, input).map((observation) => observation.value)).toEqual(await registrations(input.names));
    expect(probe.parse({ exchanges: raw.exchanges.slice(0, 1) }, { names: ["www.example.edu"], servers: SERVERS }).map((observation) => observation.value)).toEqual([
      { name: "www.example.edu", outcome: "failed", detail: "The walk of www.example.edu is not complete." },
    ]);
  });
});
