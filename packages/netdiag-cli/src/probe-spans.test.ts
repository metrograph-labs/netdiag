import { fakeClock } from "@mark1russell7/algebra/clock";
import { HTTP_PROBE, PROBE_SPAN, RECOVERY_SPAN, createRunner, defineProbe, diagnosisPort, observe, scopeOf, type FactKind, type Probe, type Target } from "@mark1russell7/netdiag";
import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { SpanStatusCode } from "@opentelemetry/api";
import { SimpleSpanProcessor } from "@opentelemetry/sdk-trace";
import { afterEach, describe, expect, it } from "vitest";
import { RUN_SPAN, inRunSpan, startTelemetry } from "./telemetry.ts";

// The spans of the probes of a run. The probes are fakes: no test sends a packet. The runner is the runner of the core,
// so the test examines the chain of the program: the context of the command line, the span of the run, and the span of each probe.

const stops: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

const LATENCY: FactKind<number> = {
  kind: "test.latency",
  layer: "tcp",
  summary: "A latency in milliseconds, for the test.",
  check: (value: unknown): value is number => typeof value === "number",
};

const OWNED: Target = { host: "192.0.2.10", kind: "ipv4", port: 443 };
const FOREIGN: Target = { host: "198.51.100.7", kind: "ipv4", port: 443 };

/** This function makes an active fake probe. Its run gives the latency of the input, or throws when `fails` is true. */
const fakeProbe = (id: string, fails = false): Probe<Target, number> =>
  defineProbe<Target, number>({
    id,
    version: "1.0.0",
    summary: "A fake probe of the test.",
    layer: "tcp",
    mode: "active",
    kinds: [LATENCY],
    tool: "fake-tool",
    peers: (input) => [input],
    available: () => Promise.resolve({ available: true }),
    run: () => (fails ? Promise.reject(new Error(`no answer from ${OWNED.host}`)) : Promise.resolve(12)),
    parse: (raw, input) => [observe(LATENCY, input, raw)],
  });

async function startCapture() {
  const capture = captureTelemetry({ sdk: "external" });
  const telemetry = await startTelemetry({ version: "0.0.0-test", spanProcessors: [new SimpleSpanProcessor({ exporter: capture.spanExporter })], env: {} });
  stops.push(() => telemetry.shutdown());
  return capture;
}

describe("the spans of the probes", () => {
  it("gives one child span of the run for each probe of a check, with its identity, its status and the kinds of its facts", async () => {
    const capture = await startCapture();
    const scope = scopeOf([{ kind: "range", cidr: "192.0.2.0/24", basis: "owned" }]);
    if (scope.tag === "err") throw new Error(scope.error.join(" "));

    const code = await inRunSpan(async () => {
      const runner = createRunner({ scope: scope.value, clock: fakeClock() });
      const outcomes = [
        await runner.run(fakeProbe("test.done"), OWNED),
        await runner.run(fakeProbe("test.fails", true), OWNED),
        await runner.run(fakeProbe("test.refused"), FOREIGN),
      ];
      expect(outcomes.map((outcome) => outcome.status)).toEqual(["done", "failed", "refused"]);
      return 0;
    });

    expect(code).toBe(0);
    const spans = await capture.spans();
    const run = spans.find((span) => span.name === RUN_SPAN);
    if (run === undefined) throw new Error("no span of the run");
    const probes = spans.filter((span) => span.name.startsWith(`${PROBE_SPAN} `));
    expect(probes.map((span) => span.name).sort()).toEqual(["probe test.done", "probe test.fails", "probe test.refused"]);
    for (const span of probes) {
      expect(span.parentSpanContext?.spanId).toBe(run.spanContext().spanId);
      expect(span.spanContext().traceId).toBe(run.spanContext().traceId);
    }

    const byId = new Map(probes.map((span) => [span.attributes["netdiag.probe.id"], span]));
    const done = byId.get("test.done");
    expect(done?.attributes).toEqual({
      "netdiag.probe.id": "test.done",
      "netdiag.probe.version": "1.0.0",
      "netdiag.probe.layer": "tcp",
      "netdiag.probe.mode": "active",
      "netdiag.probe.tool": "fake-tool",
      "netdiag.probe.status": "done",
      "netdiag.fact.count": 1,
      "netdiag.fact.kinds": ["test.latency"],
    });
    expect(done?.status.code).toBe(SpanStatusCode.UNSET);

    const failed = byId.get("test.fails");
    expect(failed?.attributes["netdiag.probe.status"]).toBe("failed");
    expect(failed?.attributes["netdiag.probe.stage"]).toBe("run");
    expect(failed?.status).toEqual({ code: SpanStatusCode.ERROR, message: "The probe failed at the stage run." });

    const refused = byId.get("test.refused");
    expect(refused?.attributes["netdiag.probe.status"]).toBe("refused");
    expect(refused?.status.code).toBe(SpanStatusCode.UNSET);

    // No span names a target: the error text, the reason of the refusal and the subject of a fact stay out of the trace.
    const text = JSON.stringify(probes.map((span) => [span.attributes, span.status, span.events]));
    expect(text).not.toContain(OWNED.host);
    expect(text).not.toContain(FOREIGN.host);
  });

  it("gives a probe span with no parent when no span is active", async () => {
    const capture = await startCapture();
    const scope = scopeOf([{ kind: "range", cidr: "192.0.2.0/24", basis: "owned" }]);
    if (scope.tag === "err") throw new Error(scope.error.join(" "));

    await createRunner({ scope: scope.value, clock: fakeClock() }).run(fakeProbe("test.alone"), OWNED);

    const [span] = await capture.spans();
    expect(span?.name).toBe("probe test.alone");
    expect(span?.parentSpanContext).toBeUndefined();
  });

  it("gives the span of a question of a service as the parent of its probes, with the action and no host", async () => {
    const capture = await startCapture();
    const input = { target: { host: OWNED.host, port: 443 }, grants: [{ kind: "range", cidr: "192.0.2.0/24", basis: "owned" }] } as const;
    const http: typeof HTTP_PROBE = {
      ...HTTP_PROBE,
      available: () => Promise.resolve({ available: true }),
      run: ({ address, scheme }) => Promise.resolve({ scheme, tcp: { address, port: 443, family: 4, start: 0, end: 7, outcome: "refused" } }),
    };
    const port = diagnosisPort({ clock: fakeClock(), visitOf: () => ({ input, options: { probes: { http }, wifi: false } }) });
    await port.diagnose({ target: { scheme: "https", host: OWNED.host, port: 443 } }, { signal: new AbortController().signal, spend: () => true });

    const spans = await capture.spans();
    const recovery = spans.find((span) => span.name === RECOVERY_SPAN);
    expect(recovery?.attributes).toMatchObject({ "netdiag.recovery.question": "diagnose", "netdiag.recovery.cause": "port.closed", "netdiag.recovery.action": "change-copy", "netdiag.recovery.cut": false });
    const probe = spans.find((span) => span.name === `${PROBE_SPAN} http.request`);
    expect(probe?.parentSpanContext?.spanId).toBe(recovery?.spanContext().spanId);
    expect(JSON.stringify(recovery?.attributes)).not.toContain(OWNED.host);
  });
});
