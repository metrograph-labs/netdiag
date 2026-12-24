import { execFile } from "node:child_process";
import { createServer } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { realClock } from "@mark1russell7/algebra/clock";
import { DIAGNOSIS_ATTRIBUTES, DIAGNOSIS_EVENT, isLayer } from "@mark1russell7/netdiag/names";
import { declare } from "@mark1russell7/otel-sink";
import { startNodeContext } from "@mark1russell7/otel-ts/node/context";
import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { embeddedProcess, localDev } from "@mark1russell7/service";
import { listen } from "@netdiag/fixtures";
import { LoggerProvider, SimpleLogRecordProcessor } from "@opentelemetry/sdk-logs";
import { SimpleSpanProcessor } from "@opentelemetry/sdk-trace";
import { describe, expect, it, onTestFinished } from "vitest";
import { check, diagnosisAttributes, type CheckDeps } from "./check.ts";
import type { CheckReport } from "./report.ts";
import { inRunSpan, RUN_SPAN, SERVICE_NAME } from "./telemetry.ts";

// The event of the diagnosis: one for each check, in the span of the run, with ids, a layer and numbers only. The last
// test sends it over OTLP to a sink in this process, and reads it from the API of the sink.

/** An address on the loopback network with no server. The check finds a fault of the layer `tcp` there. */
const HOST = "127.0.0.4";

/** This function gives a port of `host` that no server uses: a server gets it from the system, and closes. */
async function freePort(host: string): Promise<number> {
  const listening = await listen(createServer(), host);
  await listening.close();
  return listening.port;
}

/** The fields of an event of the sink that the test reads. */
interface SinkEvent {
  readonly service: string;
  readonly traceId: string;
  readonly spanId: string;
  readonly attributes: Readonly<Record<string, unknown>>;
}

const deps: CheckDeps = { clock: realClock, resolvers: [] };

/** This function starts one check of a port with no server, in the span of a run. */
async function checkClosedPort(): Promise<CheckReport> {
  const target = `${HOST}:${await freePort(HOST)}`;
  const reports: CheckReport[] = [];
  await inRunSpan(async () => {
    reports.push(await check({ target, pingCount: 0, history: false }, deps));
    return 0;
  });
  const [report] = reports;
  if (report === undefined) throw new Error("The check gave no report.");
  return report;
}

describe("the event of the diagnosis", () => {
  it("has the most probable cause and the next step, and no text of the report", () => {
    const summary = "The host nas.home.arpa refuses the connection.";
    const fault = { id: "tcp.refused", kind: "fault", layer: "tcp", probability: 0.75, summary } as unknown as CheckReport["causes"][number];
    const next = { id: "gateway.ping", step: "Ping 10.0.0.1.", gain: 0.5, observes: [] };
    expect(diagnosisAttributes({ causes: [fault], next })).toEqual({
      "netdiag.cause.id": "tcp.refused",
      "netdiag.cause.kind": "fault",
      "netdiag.cause.layer": "tcp",
      "netdiag.cause.probability": 0.75,
      "netdiag.next.id": "gateway.ping",
      "netdiag.next.gain": 0.5,
    });
    // A check with no fault has no layer, and a check with no next step has no attribute of a next step.
    const none = { id: "none", kind: "none", probability: 1, summary } as unknown as CheckReport["causes"][number];
    expect(diagnosisAttributes({ causes: [none], next: null })).toEqual({ "netdiag.cause.id": "none", "netdiag.cause.kind": "none", "netdiag.cause.probability": 1 });
    expect(diagnosisAttributes({ causes: [], next: null })).toBeUndefined();
  });

  it("comes one time for each check, in the span of the run, with no host", async () => {
    const capture = captureTelemetry({ sdk: "external" });
    const telemetry = startNodeContext({
      serviceName: SERVICE_NAME,
      spanProcessors: [new SimpleSpanProcessor({ exporter: capture.spanExporter })],
      loggerProvider: (resource) => new LoggerProvider({ resource, processors: [new SimpleLogRecordProcessor({ exporter: capture.logExporter })] }),
      env: {},
    });
    onTestFinished(() => telemetry.shutdown());
    const report = await checkClosedPort();
    const events = (await capture.logRecords()).filter((record) => record.eventName === DIAGNOSIS_EVENT);
    expect(events).toHaveLength(1);
    const [event] = events;
    expect(event?.attributes).toEqual(diagnosisAttributes(report));
    expect(isLayer(event?.attributes[DIAGNOSIS_ATTRIBUTES.layer])).toBe(true);
    const run = (await capture.spans()).find((span) => span.name === RUN_SPAN);
    expect(event?.spanContext).toMatchObject({ traceId: run?.spanContext().traceId, spanId: run?.spanContext().spanId });
    expect(JSON.stringify([event?.body, event?.attributes])).not.toContain(HOST);
  });

  it("is in the events of a sink, with the trace id of the run", async () => {
    const [port, probePort] = [await freePort("127.0.0.1"), await freePort("127.0.0.1")];
    const sink = await declare({ port, probePort, profile: localDev, path: ":memory:" }).run({ process: embeddedProcess() });
    onTestFinished(async () => void (await sink.shutdown("the test ended")));
    const endpoint = `http://127.0.0.1:${port}`;
    // The sink registers the context of this process. Thus the program runs in its own process, as it does for a user.
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [join(import.meta.dirname, "bin.ts"), "check", `${HOST}:${await freePort(HOST)}`, "--ping-count", "0", "--no-history", "--json"],
      { env: { ...process.env, OTEL_EXPORTER_OTLP_ENDPOINT: endpoint, OTEL_EXPORTER_OTLP_PROTOCOL: "http/json" } },
    );
    const report = JSON.parse(stdout) as CheckReport;

    const events = (await (await fetch(`${endpoint}/api/events?name=${DIAGNOSIS_EVENT}`)).json()) as readonly SinkEvent[];
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ service: "netdiag", attributes: diagnosisAttributes(report) });
    // The event has its resource here. The resource has no argument of the command line, because the target is one.
    expect(JSON.stringify(events)).not.toContain(HOST);
    // The trace of the event has the span of the run, and the event is in that span.
    const trace = (await (await fetch(`${endpoint}/api/trace?id=${events[0]?.traceId}`)).json()) as unknown;
    expect(JSON.stringify(trace)).toContain(`"${String(events[0]?.spanId)}"`);
    expect(JSON.stringify(trace)).not.toContain(HOST);
  }, 30_000);
});
