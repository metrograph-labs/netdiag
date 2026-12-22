import { fakeClock } from "@mark1russell7/algebra/clock";
import { describe, expect, it } from "vitest";
import { TLS_TRANSPARENCY, createRunner, factsOf, scopeOf, transparencyGrants, type NameTransparency, type ProbeOutcome } from "../index.ts";
import type { RdapGet, RdapReply, RdapRequest } from "./exchange.ts";
import {
  MAX_LOGGED_ISSUERS,
  MAX_TRANSPARENCY_NAMES,
  TRANSPARENCY_HOST,
  decideTransparency,
  identitiesOf,
  readTransparency,
  transparencyProbe,
  transparencyQuery,
  type TransparencyProbeOptions,
  type TransparencyRaw,
} from "./transparency.ts";

// The probe of the certificate logs on a fake port. Each answer of the search service is a fixture, so the tests send no request.

const entry = (names: string, start: string, issuer = "C=US, O=Example Trust, CN=E1"): Record<string, unknown> => ({
  issuer_ca_id: 1,
  issuer_name: issuer,
  common_name: names.split("\n")[0],
  name_value: names,
  id: 10,
  not_before: start,
  not_after: "2027-03-01T00:00:00",
});
const answer = (entries: readonly unknown[]): RdapReply => ({ status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify(entries) });

const ANSWERS: Readonly<Record<string, RdapReply | Error>> = {
  "www.shop.example": answer([entry("shop.example\nwww.shop.example", "2026-10-01T00:00:00"), entry("WWW.shop.example", "2026-12-01T00:00:00", "C=US, O=Other Trust, CN=R3"), entry("not.shop.example", "2026-12-09T00:00:00")]),
  "*.shop.example": answer([entry("*.shop.example", "2026-11-01T00:00:00")]),
  "down.example": new Error("The service gave no answer."),
  "busy.example": { status: 503, headers: {}, body: "" },
  "page.example": { status: 200, headers: {}, body: "<html>" },
  "object.example": { status: 200, headers: {}, body: "{}" },
  "row.example": answer([7]),
};

function fakePort(): { readonly get: RdapGet; readonly requests: RdapRequest[] } {
  const requests: RdapRequest[] = [];
  const get: RdapGet = (request) => {
    requests.push(request);
    const found = ANSWERS[new URL(request.url).searchParams.get("q") ?? ""] ?? answer([]);
    return found instanceof Error ? Promise.reject(found) : Promise.resolve(found);
  };
  return { get, requests };
}

async function run(names: readonly string[], port = fakePort(), options: TransparencyProbeOptions = {}, granted = true): Promise<ProbeOutcome<TransparencyRaw>> {
  const scope = scopeOf(granted ? transparencyGrants("a test") : []);
  if (scope.tag === "err") throw new Error(scope.error.join(" "));
  return createRunner({ scope: scope.value, clock: fakeClock(0) }).run(transparencyProbe(port.get, options), { names });
}

async function lookup(names: readonly string[], port = fakePort(), options: TransparencyProbeOptions = {}): Promise<NameTransparency[]> {
  const outcome = await run(names, port, options);
  if (outcome.status !== "done") throw new Error(JSON.stringify(outcome));
  return factsOf(TLS_TRANSPARENCY, outcome.facts).map((fact) => fact.value);
}

describe("the probe of the certificate logs", () => {
  it("counts the current certificates of a name, with the issuers and the newest certificate", async () => {
    const port = fakePort();
    expect(await lookup(["WWW.Shop.example."], port)).toEqual([
      { name: "www.shop.example", service: TRANSPARENCY_HOST, outcome: "found", identity: "www.shop.example", count: 2, issuers: ["C=US, O=Example Trust, CN=E1", "C=US, O=Other Trust, CN=R3"], newest: "2026-12-01T00:00:00" },
    ]);
    expect(port.requests.map((request) => request.url)).toEqual(["https://crt.sh/?q=www.shop.example&output=json&exclude=expired&deduplicate=Y"]);
  });

  it("asks for the wildcard of the parent when the name has no certificate, and sends each request one time", async () => {
    const port = fakePort();
    const found = await lookup(["api.shop.example", "mail.shop.example"], port);
    expect(found.map((each) => [each.name, each.outcome, each.identity])).toEqual([
      ["api.shop.example", "found", "*.shop.example"],
      ["mail.shop.example", "found", "*.shop.example"],
    ]);
    expect(port.requests.map((request) => new URL(request.url).searchParams.get("q"))).toEqual(["api.shop.example", "*.shop.example", "mail.shop.example"]);
  });

  it("gives none only when each identity of the name has no certificate", async () => {
    expect(await lookup(["a.inside.example"])).toEqual([{ name: "a.inside.example", service: TRANSPARENCY_HOST, outcome: "none" }]);
    expect(identitiesOf("shop.example")).toEqual(["shop.example"]);
  });

  it("gives failed, not none, for each answer that it cannot read", async () => {
    const found = await lookup(["down.example", "busy.example", "page.example", "object.example", "row.example"]);
    expect(found.map((each) => [each.outcome, each.detail])).toEqual([
      ["failed", "The service gave no answer."],
      ["failed", "crt.sh gave the status 503."],
      ["failed", "The answer of crt.sh is not JSON."],
      ["failed", "The answer of crt.sh is not a list of certificates."],
      ["failed", "The answer of crt.sh has an entry that is not a certificate."],
    ]);
    expect((await lookup(["www.shop.example"], fakePort(), { maxBody: 10 }))[0]).toMatchObject({ outcome: "failed", detail: expect.stringContaining("more than the limit of 10") });
  });

  it("sends no request with no grant of the search service", async () => {
    const port = fakePort();
    expect((await run(["www.shop.example"], port, {}, false)).status).toBe("refused");
    expect(port.requests).toEqual([]);
  });

  it("refuses a text that is not a name, too many names and a limit that is not positive", async () => {
    expect((await run(["a b"])).status).toBe("failed");
    expect((await run(Array.from({ length: MAX_TRANSPARENCY_NAMES + 1 }, (_, index) => `n${index}.example`))).status).toBe("failed");
    expect(() => transparencyProbe(fakePort().get, { maxBody: 0 })).toThrow(RangeError);
  });

  it("gives the next request until the lookup of a name is complete", () => {
    expect(decideTransparency("a.shop.example", () => undefined)).toEqual({ next: transparencyQuery("a.shop.example") });
    expect(transparencyProbe(fakePort().get).parse({ exchanges: [] }, { names: ["a.shop.example"] })[0]?.value).toMatchObject({ outcome: "failed", detail: "The lookup of a.shop.example is not complete." });
  });

  it("keeps a limit of the issuers in a fact", () => {
    const rows = Array.from({ length: MAX_LOGGED_ISSUERS + 3 }, (_, index) => entry("a.example", "2026-10-01T00:00:00", `CN=${String(index).padStart(2, "0")}`));
    const read = readTransparency(JSON.stringify(rows), "a.example");
    expect(read.tag === "ok" ? [read.value.count, read.value.issuers.length] : read).toEqual([MAX_LOGGED_ISSUERS + 3, MAX_LOGGED_ISSUERS]);
  });
});
