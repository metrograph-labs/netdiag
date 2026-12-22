import { metrics, type Attributes, type MeterProvider } from "@opentelemetry/api";
import { afterEach, describe, expect, it } from "vitest";
import { ESTIMATE_METER, recordEstimates } from "./estimate-metrics.ts";
import type { Fact } from "./fact.ts";
import { ICMP_ECHO, LINK_STATE, PATH_CAPTURE, type CapturedPacket, type IcmpEcho, type PathCapture } from "./kinds.ts";
import { ESTIMATE_METRICS, estimatesOf } from "./metrics/index.ts";
import { target } from "./target.ts";

const factOf = (kind: { readonly kind: string; readonly layer: Fact["layer"] }, probe: string, value: unknown): Fact => ({
  id: "f1",
  kind: kind.kind,
  layer: kind.layer,
  subject: target("192.0.2.7"),
  time: { start: 0, end: 1 },
  source: { probe, version: "1" },
  value,
});

const echo = (value: Partial<IcmpEcho>): Fact => factOf(ICMP_ECHO, "icmp.ping", { address: "192.0.2.7", outcome: "reply", sent: 4, received: 3, rttMs: [10, 12, 11], ...value });

/** This function gives a frame of the remote host or of the local host. */
const frame = (atMs: number, from: "remote" | "local", rest: Partial<CapturedPacket>): CapturedPacket =>
  ({ number: 1, atMs, src: from === "remote" ? "2001:db8::7" : "2001:db8::1", dst: from === "remote" ? "2001:db8::1" : "2001:db8::7", bytes: 1514, protocol: "tcp", flags: 0x10, ...rest }) as CapturedPacket;

const capture = (packets: readonly CapturedPacket[]): Fact => factOf(PATH_CAPTURE, "path.tshark", { address: "2001:db8::7", device: "eth0", filter: "host 2001:db8::7", outcome: packets.length === 0 ? "none" : "captured", epoch: "1700000000.0", packets } satisfies Partial<PathCapture> as PathCapture);

interface Point {
  readonly meter: string;
  readonly name: string;
  readonly unit: string | undefined;
  readonly value: number;
  readonly attributes: Attributes | undefined;
}

/** This function registers a meter provider that keeps the value of each gauge. */
function gauges(): Point[] {
  const points: Point[] = [];
  const provider = {
    getMeter: (meter: string) => ({
      createGauge: (name: string, options?: { readonly unit?: string }) => ({ record: (value: number, attributes?: Attributes) => points.push({ meter, name, unit: options?.unit, value, attributes }) }),
    }),
  };
  metrics.setGlobalMeterProvider(provider as unknown as MeterProvider);
  return points;
}

afterEach(() => metrics.disable());

describe("the estimates of a fact", () => {
  it("gives the loss, the delay, its variation and the jitter of an echo fact in base units", () => {
    const estimates = new Map(estimatesOf(echo({})).map((each) => [each.name, each]));
    expect([...estimates.keys()]).toEqual(["netdiag.loss", "netdiag.delay", "netdiag.delay.variation", "netdiag.jitter"]);
    expect(estimates.get("netdiag.loss")).toMatchObject({ value: 0.25, samples: 4, probe: "icmp.ping", family: "ipv4" });
    expect(estimates.get("netdiag.loss")?.low).toBeLessThan(0.25);
    expect(estimates.get("netdiag.loss")?.high).toBeGreaterThan(0.25);
    expect(estimates.get("netdiag.delay")).toMatchObject({ value: 0.011, samples: 3 });
    // D = 2, -1: J = 2/16, then J + (1 - J)/16 milliseconds.
    expect(estimates.get("netdiag.jitter")?.value).toBeCloseTo((0.125 + 0.875 / 16) / 1000, 12);
  });

  it("gives the loss only when no reply came, and no jitter for one reply", () => {
    expect(estimatesOf(echo({ outcome: "none", received: 0, rttMs: [] })).map((each) => each.name)).toEqual(["netdiag.loss"]);
    expect(estimatesOf(echo({ received: 1, rttMs: [10] })).map((each) => each.name)).toEqual(["netdiag.loss", "netdiag.delay", "netdiag.delay.variation"]);
  });

  it("gives the RTO and the bandwidth of a capture, each with its samples", () => {
    const packets = [
      frame(0, "local", { seq: 1, ack: 1, payload: 100 }),
      frame(20, "remote", { seq: 1, ack: 101, ackRttMs: 20, payload: 1448 }),
      frame(20.125, "remote", { seq: 1449, ack: 101, payload: 1448 }),
    ];
    expect(estimatesOf(capture(packets))).toEqual([
      expect.objectContaining({ name: "netdiag.rto", value: 1, samples: 1, family: "ipv6" }),
      expect.objectContaining({ name: "netdiag.bandwidth", value: 96_896_000, samples: 1, low: 96_896_000, high: 96_896_000 }),
    ]);
    expect(estimatesOf(capture([]))).toEqual([]);
  });

  it("gives nothing for a fact with no estimator", () => {
    expect(estimatesOf(factOf(LINK_STATE, "link.state", {}))).toEqual([]);
  });
});

describe("the metrics of the estimates", () => {
  it("records each estimate in the gauge of its name, with its unit and no host", () => {
    const points = gauges();
    const estimates = recordEstimates(echo({}), "target");
    expect(points.map(({ name, value }) => ({ name, value }))).toEqual(estimates.map(({ name, value }) => ({ name, value })));
    for (const point of points) {
      expect(point.meter).toBe(ESTIMATE_METER);
      expect(point.unit).toBe(ESTIMATE_METRICS[point.name as keyof typeof ESTIMATE_METRICS].unit);
      expect(point.attributes).toEqual({ "netdiag.probe.id": "icmp.ping", "netdiag.role": "target", "network.type": "ipv4" });
    }
    expect(JSON.stringify(points)).not.toContain("192.0.2.7");
  });

  it("records nothing with no provider", () => {
    expect(recordEstimates(echo({}))).toHaveLength(4);
  });
});
