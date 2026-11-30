import { fakeClock } from "@mark1russell7/algebra/clock";
import type { NamesReport, ZoneAnswer, ZoneResolve } from "@mark1russell7/netdiag";
import type { Print } from "@procedures/cli-kit";
import { describe, expect, it } from "vitest";
import { createNetdiagCli } from "./cli.ts";
import { formatNames, names, type NamesCommandOptions, type NamesDeps } from "./names.ts";

// The command `names` with a fake port of the zones. No test sends a packet.

const ZONES: Readonly<Record<string, ZoneAnswer>> = {
  "CNAME www.example.com": { outcome: "nodata", code: "ENODATA" },
  "SOA www.example.com": { outcome: "nodata", code: "ENODATA" },
  "SOA example.com": { outcome: "ok", soa: { primary: "ns1.example.com.", hostmaster: "hostmaster.example.com.", serial: 1 } },
  "NS example.com": { outcome: "ok", names: ["ns1.example.com", "ns2.example.net"] },
};

const resolveZone: ZoneResolve = (query) => Promise.resolve(ZONES[`${query.type} ${query.name}`] ?? { outcome: "nxdomain", code: "ENOTFOUND" });

const deps = (resolvers: readonly string[] = ["192.0.2.53"]): NamesDeps => ({ clock: fakeClock(0), resolvers, resolveZone });

describe("the command names", () => {
  it("looks up the zones with the first resolver of the computer, and sends no handshake with tls false", async () => {
    const report = await names({ names: ["www.example.com"], tls: false }, deps());
    expect(report.names).toEqual([
      { name: "www.example.com", chain: ["www.example.com"], zones: [{ zone: "example.com", holds: "www.example.com", nameservers: ["ns1.example.com", "ns2.example.net"] }], problems: [] },
    ]);
    expect(report.facts.map((fact) => fact.kind)).toEqual(["dns.zone"]);
    expect(formatNames(report)).toBe(["www.example.com", "  zone example.com (holds www.example.com)", "    name servers: ns1.example.com, ns2.example.net"].join("\n"));
  });

  it("refuses a resolver that is not an IP address, and a computer with no resolver", async () => {
    await expect(names({ names: ["www.example.com"], resolver: "dns.example" }, deps())).rejects.toThrow(RangeError);
    await expect(names({ names: ["www.example.com"] }, deps([]))).rejects.toThrow(/no DNS resolver/);
  });

  it("gives the registrar, the aliases, the root CA and each problem in the text", () => {
    const report: NamesReport = {
      names: [
        {
          name: "api.example.org",
          chain: ["api.example.org", "edge.cdn.example.net"],
          zones: [
            { zone: "example.org", holds: "api.example.org", nameservers: ["ns.example.org"], registration: { name: "example.org", outcome: "found", domain: "example.org", registry: "rdap.example", registrar: "Registrar B" } },
            { zone: "cdn.example.net", holds: "edge.cdn.example.net", nameservers: ["a.cdn.example.net"], registration: { name: "cdn.example.net", outcome: "unlisted", detail: "No registry." } },
          ],
          certificate: { address: "192.0.2.10", rootOrganization: "Root Org", trust: "public" },
          problems: ["A problem of the name."],
        },
      ],
      facts: [],
      problems: ["A problem of a run."],
    };
    expect(formatNames(report).split("\n")).toEqual([
      "api.example.org",
      "  aliases: edge.cdn.example.net",
      "  zone example.org (holds api.example.org), registrar Registrar B (example.org)",
      "    name servers: ns.example.org",
      "  zone cdn.example.net (holds edge.cdn.example.net), registration unlisted",
      "    name servers: a.cdn.example.net",
      "  root CA: Root Org (trust public)",
      "  problem: A problem of the name.",
      "problem: A problem of a run.",
    ]);
  });

  it("reads each name and the flags on the command line", async () => {
    const calls: NamesCommandOptions[] = [];
    const out: string[] = [];
    const print: Print = {
      info: (message) => out.push(message),
      error: (message) => out.push(message),
      success: (message) => out.push(message),
      warning: (message) => out.push(message),
      table: () => undefined,
      spin: () => ({ stop: () => undefined, succeed: () => undefined, fail: () => undefined, text: "" }),
    };
    const cli = createNetdiagCli({
      print,
      terminal: { stdinIsTTY: false, stdoutIsTTY: false, env: {} },
      check: () => Promise.reject(new Error("The test starts no check.")),
      names: (options) => {
        calls.push(options);
        return Promise.resolve({ names: [], facts: [], problems: [] });
      },
    });
    expect(await cli.run(["names", "a.example", "b.example", "--resolver", "192.0.2.53", "--no-tls"])).toBe(0);
    expect(calls).toEqual([{ names: ["a.example", "b.example"], resolver: "192.0.2.53", tls: false }]);
  });
});
