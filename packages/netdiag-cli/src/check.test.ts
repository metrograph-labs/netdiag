import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer as createHttpsServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { realClock, type Clock } from "@mark1russell7/algebra/clock";
import type { ToolRunOptions } from "@mark1russell7/netdiag/tools";
import { authority, fakeToolHost, listen, startDnsServer, type Authority, type DnsServer, type FakeRule, type Pems } from "@netdiag/fixtures";
import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { SimpleSpanProcessor } from "@opentelemetry/sdk-trace";
import { afterEach, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import { PATH_ORIGIN, PATH_OWNER, RDAP_BOOTSTRAP, isFactOf, type Cause, type RdapGet, type TxtResolve, type VisitRole } from "@mark1russell7/netdiag";
import { check, isGoodCheck, type CheckDeps } from "./check.ts";
import { createNetdiagCli } from "./cli.ts";
import { openHistory } from "./history-store.ts";
import { formatReport, readCheckReport, type CheckReport } from "./report.ts";
import { inRunSpan, RUN_SPAN, startTelemetry } from "./telemetry.ts";

// The check from end to end on the loopback addresses: a DNS server of the fixtures on 127.0.0.1, an HTTPS server on
// 127.0.0.2 and a fake host of ping. No assertion examines a time.

const NAME = "www.shop.test";
const REFERENCE = "ref.shop.test";
/** A name with no local suffix, for the lookup in the certificate logs. The zone of the test gives it a loopback address. */
const PUBLIC_NAME = "www.example.com";
/** A name that the zone has, and that the user does not name. The check never asks for it or probes its address. */
const OUTSIDE = "outside.shop.test";
const RESOLVER = "127.0.0.1";
const SERVER = "127.0.0.2";
const OUTSIDE_ADDRESS = "127.0.0.3";
/** The roles of the probes that send packets. A later role, for example a passive read of this computer, is not in the list. */
const ROLES: readonly VisitRole[] = ["target", "reference", "gateway"];
const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

let ca: Authority;
let leaf: Pems;

beforeAll(async () => {
  ca = await authority("netdiag check root");
  leaf = await ca.issue([NAME, REFERENCE, PUBLIC_NAME, SERVER]);
}, 60_000);

async function httpsServer(): Promise<number> {
  const server = createHttpsServer(leaf, (_request, response) => response.end("shop"));
  const listening = await listen(server, SERVER);
  closers.push(() => listening.close());
  return listening.port;
}

async function dnsServer(): Promise<DnsServer> {
  const server = await startDnsServer({
    host: RESOLVER,
    zone: { [NAME]: { rcode: 0, a: [SERVER] }, [REFERENCE]: { rcode: 0, a: [SERVER] }, [PUBLIC_NAME]: { rcode: 0, a: [SERVER] }, [OUTSIDE]: { rcode: 0, a: [OUTSIDE_ADDRESS] } },
  });
  closers.push(() => server.close());
  return server;
}

/**
 * This clock adds 1 ms at each read, and its timers are real. On a loopback address, a TCP connect takes a small part of
 * 1 ms and a TLS handshake takes the time of its calculations. Thus the ratio of the two real times has no meaning there.
 */
function countingClock(): Clock {
  let ms = 0;
  return Object.assign(Object.create(realClock) as Clock, { now: () => (ms += 1) });
}

/** The English output of iputils ping: two requests, two replies. */
function pingText(address: string): string {
  return [
    `PING ${address} (${address}) 56(84) bytes of data.`,
    `64 bytes from ${address}: icmp_seq=1 ttl=64 time=0.045 ms`,
    `64 bytes from ${address}: icmp_seq=2 ttl=64 time=0.051 ms`,
    "",
    `--- ${address} ping statistics ---`,
    "2 packets transmitted, 2 received, 0% packet loss, time 201ms",
    "",
  ].join("\n");
}

/** A fake ping that answers each address, so that only the scope of the check limits the requests. The rules of `first` go first. */
function pingHost(first: readonly FakeRule[] = []) {
  const version: FakeRule = [(args) => args[0] === "-V", { exitCode: 0, stdout: "ping from iputils 20240117\n", stderr: "" }];
  const reply: FakeRule = [() => true, { exitCode: 0, stdout: "", stderr: "" }];
  const replies = [SERVER, RESOLVER, OUTSIDE_ADDRESS].map((address): FakeRule => [(args) => args.at(-1) === address, { exitCode: 0, stdout: pingText(address), stderr: "" }]);
  return fakeToolHost<ToolRunOptions>("linux", [...first, version, ...replies, reply]);
}

/** A public address in the range of the bootstrap below. The fake registry has no network for it. */
const PUBLIC_HOP = "8.8.4.4";
const BOOTSTRAP = JSON.stringify({ version: "1.0", publication: "2026-11-03T22:00:01Z", services: [[["8.0.0.0/8"], ["https://rdap.arin.net/registry/"]]] });
const hop = (count: number, host: string) => ({ count, host, "Loss%": 0, Snt: 2, Last: 0.5, Best: 0.4, Avg: 0.6, Wrst: 1.2, StDev: 0.1 });
/** The JSON report of mtr 0.95 for the path to the server: a private router, a public router and the server. */
const MTR_REPORT = JSON.stringify({ report: { mtr: { src: "lab", dst: SERVER, tos: 0, tests: 2 }, hubs: [hop(1, "10.0.0.1"), hop(2, PUBLIC_HOP), hop(3, SERVER)] } });
const MTR_RULES: readonly FakeRule[] = [
  [(args, command) => command === "mtr" && args[0] === "--version", { exitCode: 0, stdout: "mtr 0.95\n", stderr: "" }],
  [(args, command) => command === "mtr" && args[0] === "--json", { exitCode: 0, stdout: MTR_REPORT, stderr: "" }],
];

describe("a check from end to end", () => {
  it("looks up the owners of the hops of mtr with owners, through the port of RDAP", async () => {
    const port = await httpsServer();
    const urls: string[] = [];
    const rdap: RdapGet = (request) => {
      urls.push(request.url);
      return Promise.resolve(request.url === RDAP_BOOTSTRAP.ipv4 ? { status: 200, headers: {}, body: BOOTSTRAP } : { status: 404, headers: {}, body: "" });
    };
    const deps = { clock: realClock, tools: pingHost(MTR_RULES), resolvers: [], tls: { roots: [ca.cert] }, rdap };
    const report = await check({ target: `${SERVER}:${port}`, pingCount: 0, owners: true, mtrCycles: 2 }, deps);
    const owners = report.facts.flatMap(({ fact }) => (isFactOf(PATH_OWNER, fact) ? [`${fact.value.address} ${fact.value.outcome}`] : []));
    expect(owners).toEqual(["10.0.0.1 special", `${PUBLIC_HOP} unregistered`, `${SERVER} special`]);
    expect(urls).toEqual([RDAP_BOOTSTRAP.ipv4, `https://rdap.arin.net/registry/ip/${PUBLIC_HOP}`]);
    expect(formatReport(report)).toContain(`  ${PUBLIC_HOP}: the registry has no network for this address`);
    // Without the option owners, the check looks up no owner, also with a port.
    const plain = await check({ target: `${SERVER}:${port}`, pingCount: 0, mtrCycles: 2 }, deps);
    expect(plain.facts.some(({ fact }) => isFactOf(PATH_OWNER, fact))).toBe(false);
    expect(urls).toHaveLength(2);
  });

  it("looks up the origin AS of the public hops of mtr with owners, through the port of TXT queries", async () => {
    const port = await httpsServer();
    const dns = await dnsServer();
    const queries: string[] = [];
    const origins: TxtResolve = (query) => {
      queries.push(`${query.name} ${query.resolver}:${query.port}`);
      return Promise.resolve({ outcome: "ok", records: [["64500 | 8.8.4.0/24 | ZZ | arin | 2000-01-01"]] });
    };
    const rdap: RdapGet = (request) =>
      Promise.resolve(request.url === RDAP_BOOTSTRAP.ipv4 ? { status: 200, headers: {}, body: BOOTSTRAP } : { status: 404, headers: {}, body: "" });
    const deps = { clock: realClock, tools: pingHost(MTR_RULES), resolvers: [], tls: { roots: [ca.cert] }, rdap, origins };
    const options = { target: `${SERVER}:${port}`, resolver: `${RESOLVER}:${dns.port}`, pingCount: 0, mtrCycles: 2 };
    const report = await check({ ...options, owners: true }, deps);
    const found = report.facts.flatMap(({ fact }) => (isFactOf(PATH_ORIGIN, fact) ? [`${fact.value.address} ${fact.value.outcome}`] : []));
    expect(found).toEqual(["10.0.0.1 special", `${PUBLIC_HOP} found`, `${SERVER} special`]);
    expect(queries).toEqual([`4.4.8.8.origin.asn.cymru.com ${RESOLVER}:${dns.port}`]);
    expect(formatReport(report)).toContain(`  ${PUBLIC_HOP}: the registry has no network for this address, AS64500`);
    // Without the option owners, the check sends no TXT query, also with a port.
    const plain = await check(options, deps);
    expect(plain.facts.some(({ fact }) => isFactOf(PATH_ORIGIN, fact))).toBe(false);
    expect(queries).toHaveLength(1);
  });

  it("looks up a name with a private root in the certificate logs with certLogs, with a span that does not name the host", async () => {
    const port = await httpsServer();
    const dns = await dnsServer();
    const asked: string[] = [];
    const logs: RdapGet = (request) => {
      asked.push(request.url);
      const body = JSON.stringify([{ issuer_name: "C=US, O=Example Trust, CN=E1", common_name: PUBLIC_NAME, name_value: PUBLIC_NAME, not_before: "2026-11-01T00:00:00" }]);
      return Promise.resolve({ status: 200, headers: {}, body });
    };
    const deps: CheckDeps = { clock: countingClock(), resolvers: [], tls: { roots: [ca.cert] }, logs };
    const options = { target: `${PUBLIC_NAME}:${port}`, resolver: `${RESOLVER}:${dns.port}`, pingCount: 0 };
    const capture = captureTelemetry({ sdk: "external" });
    const telemetry = await startTelemetry({ version: "0.0.0-test", spanProcessors: [new SimpleSpanProcessor({ exporter: capture.spanExporter })], env: {} });
    onTestFinished(() => telemetry.shutdown());
    let report: CheckReport | undefined;
    await inRunSpan(async () => {
      report = await check({ ...options, certLogs: true }, deps);
      return 0;
    });
    expect(report?.evidence).toContainEqual(expect.objectContaining({ feature: "tls.logged", value: "logged", primary: true }));
    expect(asked).toHaveLength(1);
    const span = (await capture.spans()).find((each) => each.attributes["netdiag.probe.id"] === "ct.search");
    expect(span?.attributes).toMatchObject({ "netdiag.probe.status": "done", "netdiag.fact.kinds": ["tls.transparency"] });
    expect(JSON.stringify([span?.name, span?.attributes, span?.events])).not.toContain(PUBLIC_NAME);
    // Without the option, the check sends no name to the search service, also with a port.
    const plain = await check(options, deps);
    expect(plain.evidence.some((item) => item.feature === "tls.logged")).toBe(false);
    const healthy = (each: CheckReport | undefined): number => each?.causes.find((cause) => cause.kind === "none")?.probability ?? 0;
    expect(healthy(report)).toBeLessThan(healthy(plain));
    expect(asked).toHaveLength(1);
  });

  it("probes only the named hosts, the resolver, the gateway and the addresses of the named hosts", async () => {
    const port = await httpsServer();
    const dns = await dnsServer();
    const tools = pingHost();
    const report = await check(
      { target: `https://${NAME}:${port}/`, reference: [`${REFERENCE}:${port}`], resolver: `${RESOLVER}:${dns.port}`, gateway: RESOLVER, pingCount: 2 },
      { clock: realClock, tools, resolvers: [], tls: { roots: [ca.cert] } },
    );
    expect(report.problems.filter((item) => ROLES.includes(item.role))).toEqual([]);
    expect([...new Set(dns.asked)].sort()).toEqual([NAME, REFERENCE].sort());
    const pinged = tools.calls.filter((call) => call.command === "ping" && call.args[0] !== "-V").map((call) => call.args.at(-1));
    expect([...new Set(pinged)].sort()).toEqual([RESOLVER, SERVER].sort());
    // The check also reads the Wi-Fi link of this computer. The fake iw gives no interface.
    expect(tools.calls.filter((call) => call.command === "iw").map((call) => call.args.join(" "))).toEqual(["--version", "dev"]);
    // The scope rule holds the probes that send packets. A passive read of this computer has no remote subject.
    const active = new Set(["dns.answer", "icmp.echo", "tcp.connect", "tls.handshake", "http.response"]);
    const subjects = new Set(report.facts.filter((item) => active.has(item.fact.kind)).map((item) => item.fact.subject.host));
    expect(subjects.size).toBeGreaterThan(0);
    for (const host of subjects) expect([NAME, REFERENCE, SERVER, RESOLVER]).toContain(host);
    expect(subjects.has(OUTSIDE_ADDRESS)).toBe(false);
    expect(report.facts.map((item) => `${item.role} ${item.fact.kind}`)).toEqual(
      expect.arrayContaining(["target dns.answer", "target icmp.echo", "target http.response", "reference http.response", "gateway icmp.echo"]),
    );
  });

  it("reads the visit into evidence, causes and a JSON report", async () => {
    const port = await httpsServer();
    const dns = await dnsServer();
    const report = await check(
      { target: NAME, port, reference: [`${REFERENCE}:${port}`], resolver: `${RESOLVER}:${dns.port}`, pingCount: 2 },
      { clock: realClock, tools: pingHost(), resolvers: [], tls: { roots: [ca.cert] } },
    );
    expect(report.evidence).toContainEqual(expect.objectContaining({ feature: "dns.answer", value: "ok", primary: true }));
    expect(report.evidence).toContainEqual(expect.objectContaining({ feature: "http.status", value: "ok", primary: true }));
    expect(report.evidence).toContainEqual(expect.objectContaining({ feature: "http.status", value: "ok", primary: false }));
    expect(report.causes.reduce((sum, cause) => sum + cause.probability, 0)).toBeCloseTo(1, 9);
    // The user gave no gateway, so a next step can ask for it. No step probes a host outside the scope.
    for (const step of report.choices) expect(["target.", "reference.", "gateway."].some((role) => step.id.startsWith(role))).toBe(true);
    expect(JSON.parse(JSON.stringify(report))).toEqual(report);
  });

  it("gives a check of the command line its result through the program", async () => {
    const port = await httpsServer();
    const dns = await dnsServer();
    const out: string[] = [];
    const errors: string[] = [];
    const cli = createNetdiagCli({
      print: {
        info: (message) => out.push(message),
        error: (message) => errors.push(message),
        success: (message) => out.push(message),
        warning: (message) => errors.push(message),
        table: () => undefined,
        spin: () => ({ stop: () => undefined, succeed: () => undefined, fail: () => undefined, text: "" }),
      },
      terminal: { stdinIsTTY: false, stdoutIsTTY: false, env: {} },
      check: (options, signal) => check(options, { clock: realClock, tools: pingHost(), resolvers: [], tls: { roots: [ca.cert] }, signal }),
    });
    const code = await cli.run(["check", NAME, "--port", String(port), "--resolver", `${RESOLVER}:${dns.port}`, "--ping-count", "2", "--json"]);
    expect(errors).toEqual([]);
    expect(code).toBe(0);
    const report = JSON.parse(out.join("\n")) as CheckReport;
    expect(report).toMatchObject({ format: "netdiag-check/1", target: `${NAME}:${port}` });
    expect(report.problems.filter((item) => ROLES.includes(item.role))).toEqual([]);
  });
});

describe("the telemetry of the check", () => {
  it("gives the estimates of the visit as metrics and records, with no host", async () => {
    const port = await httpsServer();
    const capture = captureTelemetry();
    onTestFinished(capture.register());
    const deps = { clock: realClock, tools: pingHost(), resolvers: [], tls: { roots: [ca.cert] } };
    await check({ target: `${SERVER}:${port}`, pingCount: 2 }, deps);

    const records = (await capture.logRecords()).filter((each) => each.attributes["netdiag.estimate.name"] !== undefined);
    const loss = records.find((each) => each.attributes["netdiag.estimate.name"] === "netdiag.loss" && each.attributes["netdiag.role"] === "target");
    expect(loss?.attributes).toMatchObject({ "netdiag.probe.id": "icmp.ping", "netdiag.estimate.value": 0, "netdiag.estimate.samples": 2 });
    // Two replies give a point value and a wide interval. The record keeps the interval, and the gauge does not have it.
    expect(loss?.attributes["netdiag.estimate.high"]).toBeGreaterThan(0.1);
    const delay = records.find((each) => each.attributes["netdiag.estimate.name"] === "netdiag.delay");
    expect(delay?.attributes["netdiag.estimate.value"]).toBeCloseTo(0.000_048, 9);

    const points = await capture.metricPoints();
    expect(points.filter((point) => point.attributes["netdiag.probe.id"] === "icmp.ping").map((point) => point.name)).toEqual(expect.arrayContaining(["netdiag.loss", "netdiag.delay"]));

    for (const attributes of [...records, ...points].map((each) => JSON.stringify(each.attributes))) expect(attributes).not.toContain(SERVER);
  });

  it("puts the most probable cause on the span of the run", async () => {
    const port = await httpsServer();
    const capture = captureTelemetry({ sdk: "external" });
    const telemetry = await startTelemetry({ version: "0.0.0-test", spanProcessors: [new SimpleSpanProcessor({ exporter: capture.spanExporter })], env: {} });
    onTestFinished(() => telemetry.shutdown());
    let cause: Cause | undefined;
    await inRunSpan(async () => {
      cause = (await check({ target: `${SERVER}:${port}`, pingCount: 0 }, { clock: realClock, tools: pingHost(), resolvers: [], tls: { roots: [ca.cert] } })).causes[0];
      return 0;
    });
    const run = (await capture.spans()).find((span) => span.name === RUN_SPAN);
    expect(run?.attributes).toMatchObject({ "netdiag.cause.id": cause?.id, "netdiag.cause.kind": cause?.kind, "netdiag.cause.probability": cause?.probability });
    expect(JSON.stringify(run?.attributes)).not.toContain(SERVER);
  });
});

describe("a check with the history of the good checks", () => {
  /** This function gives the parts of a check with a history in a new folder, and a server with a root that no public store has. */
  async function setup(): Promise<{ readonly folder: string; readonly target: string; readonly deps: CheckDeps }> {
    const folder = mkdtempSync(join(tmpdir(), "netdiag-check-"));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const port = await httpsServer();
    const history = () => openHistory({ folder, system: { platform: "linux", run: () => Promise.reject(new Error("No program.")) } });
    return { folder, target: `${SERVER}:${port}`, deps: { clock: countingClock(), tools: pingHost(), resolvers: [], tls: { roots: [ca.cert] }, history } };
  }

  it("compares a host with its last good check, and keeps the values of a good check", async () => {
    const { folder, target, deps } = await setup();
    const first = await check({ target, pingCount: 2 }, { ...deps, history: undefined });
    // A private root with no history has the facts of an interception. The check has a doubt, thus it keeps nothing.
    expect(isGoodCheck(first)).toBe(false);
    await check({ target, pingCount: 2 }, deps);
    expect(readdirSync(folder)).toEqual(["history.key"]);

    // The root of an earlier good check explains the private trust.
    const store = await deps.history?.();
    const steps = first.facts.map((item) => ({ kind: "fact" as const, ...item }));
    expect(await store?.keep(SERVER, Number(target.split(":")[1]), steps)).toBe(true);
    const capture = captureTelemetry();
    onTestFinished(capture.register());
    const good = await check({ target, pingCount: 2 }, deps);
    expect(good.evidence).toContainEqual(expect.objectContaining({ feature: "tls.root", value: "same", primary: true }));
    expect(isGoodCheck(good)).toBe(true);
    expect(formatReport(good).join("\n")).toContain("The history of the good checks (1)");
    // The report with a baseline fact is a valid report. It has the id of the key and no key.
    expect(readCheckReport(JSON.parse(JSON.stringify(good))).tag).toBe("ok");
    expect(JSON.stringify(good)).toContain(store?.hasher.id);
    const record = (await capture.logRecords()).find((each) => each.attributes["netdiag.history.hosts"] !== undefined);
    expect(record?.attributes).toMatchObject({ "netdiag.history.hosts": 1, "netdiag.history.read": 1, "netdiag.history.kept": 1 });
    expect(JSON.stringify(record?.attributes)).not.toContain(SERVER);
  });

  it("gives a changed root as evidence, and does not keep the new root", async () => {
    const { target, deps } = await setup();
    const store = await deps.history?.();
    const steps = (await check({ target, pingCount: 0 }, { ...deps, history: undefined })).facts.map((item) => ({ kind: "fact" as const, ...item }));
    const port = Number(target.split(":")[1]);
    const other = JSON.parse(JSON.stringify(steps).replace(/"root":"[^"]*"/g, '"root":"00:11"')) as typeof steps;
    await store?.keep(SERVER, port, other);
    const before = await store?.read(SERVER, port);
    const report = await check({ target, pingCount: 2 }, deps);
    expect(report.evidence).toContainEqual(expect.objectContaining({ feature: "tls.root", value: "changed", primary: true }));
    expect(isGoodCheck(report)).toBe(false);
    expect(await store?.read(SERVER, port)).toEqual(before);
  });

  it("reads and keeps nothing with the option history off", async () => {
    const { folder, target, deps } = await setup();
    const report = await check({ target, pingCount: 0, history: false }, deps);
    expect(readdirSync(folder)).toEqual([]);
    expect(report.problems.filter((item) => item.problem.includes("history"))).toEqual([]);
  });

  it("goes on with a problem of this computer when the history fails", async () => {
    const { target, deps } = await setup();
    const report = await check({ target, pingCount: 0 }, { ...deps, history: () => Promise.reject(new Error("The disk is full.")) });
    expect(report.problems).toContainEqual({ role: "local", host: "localhost", problem: "The read of the history of the good checks failed. The disk is full." });
    expect(report.facts.length).toBeGreaterThan(0);
  });
});
