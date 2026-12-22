import { fakeClock } from "@mark1russell7/algebra/clock";
import { fakeToolHost, type FakeRule } from "@netdiag/fixtures";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_HOLD_MS,
  DEFAULT_STOP_MS,
  DNS_PROBE,
  HTTP_PROBE,
  diagnosisPort,
  probeBytes,
  waitKey,
  type DiagnosisPortOptions,
  type Grant,
  type PortBudget,
  type PortFailure,
  type VisitInput,
  type VisitProbes,
} from "./index.ts";
import type { ToolRunOptions } from "./tools/index.ts";
import { pingProbe } from "./tools/ping.ts";

// The adapter operates with fake runs of the real probes: no packet leaves the test. Each world is a set of answers.

const NAME = "www.shop.test";
const SERVER = "192.0.2.80";
const GATEWAY = "192.0.2.1";
const RESOLVER = "192.0.2.53";
const range = (cidr: string): Grant => ({ kind: "range", cidr, basis: "owned" });
const INPUT: VisitInput = { target: { host: NAME, port: 443 }, gateway: GATEWAY, resolver: { address: RESOLVER }, grants: [range("192.0.2.0/24")] };
const FAILURE: PortFailure = { target: { scheme: "https", host: NAME, port: 443 } };

/** A world: the answer of the resolver, the outcome of the TCP connect and the addresses that answer an echo request. */
interface World {
  dns: "ok" | "timeout" | "nxdomain";
  connect: "connected" | "refused" | "timeout";
  alive: readonly string[];
}

const pingText = (address: string, received: number): string =>
  [
    `PING ${address} (${address}) 56(84) bytes of data.`,
    ...Array.from({ length: received }, (_, index) => `64 bytes from ${address}: icmp_seq=${index + 1} ttl=64 time=0.${45 + index} ms`),
    "",
    `--- ${address} ping statistics ---`,
    `4 packets transmitted, ${received} received, ${received === 0 ? 100 : 0}% packet loss, time 3000ms`,
    "",
  ].join("\n");

/** This function gives the probes of a world, with the parse of each real probe, and the list of the runs. */
function probesOf(world: World): { readonly probes: Partial<VisitProbes>; readonly runs: string[] } {
  const runs: string[] = [];
  const available = () => Promise.resolve({ available: true } as const);
  const rules: FakeRule[] = [
    [(args) => args[0] === "-V", { exitCode: 0, stdout: "ping from iputils 20240117\n", stderr: "" }],
    ...[SERVER, GATEWAY].flatMap((address): FakeRule[] => {
      const reply = (): boolean => world.alive.includes(address);
      return [
        [(args) => args.at(-1) === address && reply(), { exitCode: 0, stdout: pingText(address, 4), stderr: "" }],
        [(args) => args.at(-1) === address, { exitCode: 1, stdout: pingText(address, 0), stderr: "" }],
      ];
    }),
  ];
  const ping = pingProbe(fakeToolHost<ToolRunOptions>("linux", rules));
  return {
    runs,
    probes: {
      ping: { ...ping, run: (input, context) => (runs.push(`ping ${input.address}`), ping.run(input, context)) },
      dns: {
        ...DNS_PROBE,
        available,
        run: (input) => {
          runs.push(`dns ${input.record ?? "A"}`);
          const base = { name: input.name, record: input.record ?? "A", resolver: `${input.resolver}:53`, start: 0, end: 4 };
          if (world.dns !== "ok") return Promise.resolve({ ...base, outcome: world.dns, addresses: [] });
          return Promise.resolve(input.record === "AAAA" ? { ...base, outcome: "nodata" as const, addresses: [] } : { ...base, outcome: "ok" as const, addresses: [SERVER] });
        },
      },
      http: {
        ...HTTP_PROBE,
        available,
        run: (input) => {
          runs.push(`http ${input.address}`);
          return Promise.resolve({ scheme: input.scheme, tcp: { address: input.address, port: 443, family: 4 as const, start: 0, end: 7, outcome: world.connect } });
        },
      },
    },
  };
}

/** This function gives a budget of some probes, with the bytes of each request and the count of the refusals. */
function budgetOf(probes: number, signal: AbortSignal = new AbortController().signal): PortBudget & { readonly spent: number[]; refused: number } {
  const budget = {
    signal,
    spent: [] as number[],
    refused: 0,
    spend(bytes: number): boolean {
      if (budget.spent.length >= probes) {
        budget.refused += 1;
        return false;
      }
      budget.spent.push(bytes);
      return true;
    },
  };
  return budget;
}

function portOf(world: World, options: Partial<DiagnosisPortOptions> = {}) {
  const { probes, runs } = probesOf(world);
  const clock = fakeClock(1000);
  const interfaces = () => ({ eth0: [{ address: "192.0.2.10", cidr: "192.0.2.10/24", internal: false }] });
  return { runs, port: diagnosisPort({ clock, visitOf: () => ({ input: INPUT, options: { probes, interfaces, wifi: false, mtu: "never" } }), ...options }) };
}

const HEALTHY: World = { dns: "ok", connect: "connected", alive: [SERVER, GATEWAY] };

describe("the key of a failure", () => {
  it("is the scheme, the host and the port in canonical form", () => {
    const { port } = portOf(HEALTHY);
    expect(port.key(FAILURE)).toBe(`https://${NAME}:443`);
    expect(port.key({ target: { scheme: "https", host: "WWW.Shop.test.", port: 443 } })).toBe(port.key(FAILURE));
    expect(port.key({ target: { scheme: "http", host: "2001:DB8::1", port: 80 } })).toBe("http://[2001:db8::1]:80");
    expect(port.key({ target: null })).toBe("none");
  });

  it("of a wait is the part of the network, and the address of a resolver", () => {
    expect(waitKey("network", INPUT)).toBe("network");
    expect(waitKey("upstream", INPUT)).toBe("upstream");
    expect(waitKey("resolver", INPUT)).toBe(`resolver ${RESOLVER}:53`);
    expect(waitKey("resolver", { ...INPUT, resolver: undefined })).toBe("resolver");
  });
});

describe("the verdict of a failure", () => {
  it("of a closed port changes the copy, with the evidence and no name of a host", async () => {
    const { port } = portOf({ ...HEALTHY, connect: "refused" });
    const verdict = await port.diagnose(FAILURE, budgetOf(100));
    expect(verdict).toMatchObject({ cause: "port.closed", action: { kind: "change-copy" }, until: 1000 + DEFAULT_HOLD_MS });
    expect(verdict.confidence).toBeGreaterThan(0.5);
    expect(verdict.confidence).toBeLessThanOrEqual(1);
    expect(verdict.facts).toContain("tcp.connect refused");
    expect(verdict.facts.join(" ")).not.toMatch(/shop|192\.0\.2/);
  });

  it("of a missing name stops for the time of its rule, in milliseconds", async () => {
    const { port } = portOf({ ...HEALTHY, dns: "nxdomain" });
    const verdict = await port.diagnose(FAILURE, budgetOf(100));
    expect(verdict).toMatchObject({ cause: "name.missing", action: { kind: "stop", until: { value: 300_000, unit: "ms" } }, until: 301_000 });
  });

  it("holds a stop with no time for the option stopMs, and refuses a time that is not over 0", () => {
    expect(DEFAULT_STOP_MS).toBeGreaterThan(DEFAULT_HOLD_MS);
    for (const options of [{ holdMs: 0 }, { stopMs: Number.POSITIVE_INFINITY }, { holdMs: Number.NaN }]) expect(() => portOf(HEALTHY, options)).toThrow(RangeError);
  });

  it("has no action and starts no probe for no target, a scheme that is not of the web, and no visit", async () => {
    const { port, runs } = portOf(HEALTHY);
    const { port: closed } = portOf(HEALTHY, { visitOf: () => null });
    const budget = budgetOf(100);
    const none = { cause: "unknown", confidence: 0, action: { kind: "none" }, facts: [] };
    expect(await port.diagnose({ target: null }, budget)).toMatchObject(none);
    expect(await port.diagnose({ target: { scheme: "postgres", host: NAME, port: 5432 } }, budget)).toMatchObject(none);
    expect(await port.diagnose({ target: { scheme: "constructor", host: NAME, port: 1 } }, budget)).toMatchObject(none);
    expect(await closed.diagnose(FAILURE, budget)).toMatchObject(none);
    expect(runs).toEqual([]);
    expect(budget.spent).toEqual([]);
  });
});

describe("the budget of a diagnosis", () => {
  it("pays for each active probe before it starts", async () => {
    const { port, runs } = portOf(HEALTHY);
    const budget = budgetOf(100);
    await port.diagnose(FAILURE, budget);
    expect(runs).toEqual(["dns A", "dns AAAA", `ping ${SERVER}`, `http ${SERVER}`, `ping ${GATEWAY}`]);
    expect(budget.spent).toEqual([3072, 3072, 784, 65_536 + 16_384, 784]);
  });

  it("asks one time after the last place, and starts no more probe", async () => {
    const { port, runs } = portOf(HEALTHY);
    const budget = budgetOf(2);
    await port.diagnose(FAILURE, budget);
    expect(runs).toEqual(["dns A", "dns AAAA"]);
    expect(budget.refused).toBe(1);
  });

  it("settles after an abort, and starts no probe", async () => {
    const { port, runs } = portOf(HEALTHY);
    const budget = budgetOf(100, AbortSignal.abort(new Error("the service closes")));
    expect((await port.diagnose(FAILURE, budget)).facts).not.toContain("tcp.connect connected");
    expect(runs).toEqual([]);
    expect(budget.spent).toEqual([]);
  });

  it("has a high estimate for the bytes of each probe, from its input", () => {
    expect(probeBytes("dns.query", { tries: 1 })).toBe(1024);
    expect(probeBytes("icmp.ping", { count: 2 })).toBe(392);
    expect(probeBytes("path.mtr", { cycles: 10 })).toBe(58_800);
    expect(probeBytes("http.request", { maxBytes: 0 })).toBe(16_384);
    expect(probeBytes("path.mtu", undefined)).toBe(131_072);
  });
});

describe("a wait on the network", () => {
  it("ends when the visit of the wait finds the network again", async () => {
    const world: World = { dns: "timeout", connect: "timeout", alive: [] };
    const { port } = portOf(world);
    const verdict = await port.diagnose(FAILURE, budgetOf(100));
    expect(verdict).toMatchObject({ cause: "gateway.down", action: { kind: "wait-network", key: "network" } });
    expect(await port.recovered("network", budgetOf(100))).toBe(false);
    Object.assign(world, HEALTHY);
    // A visit that the budget stops tells nothing, thus the wait goes on.
    expect(await port.recovered("network", budgetOf(1))).toBe(false);
    expect(await port.recovered("network", budgetOf(100))).toBe(true);
  });

  it("is not there for a key that no verdict gave", async () => {
    const { port, runs } = portOf(HEALTHY);
    expect(await port.recovered("upstream", budgetOf(100))).toBe(true);
    expect(runs).toEqual([]);
  });
});
