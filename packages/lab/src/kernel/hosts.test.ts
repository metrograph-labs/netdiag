import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOST_TOPOLOGIES, HOST_TOPOLOGY_NAMES } from "@mark1russell7/harness";
import { STANDARD_ACTIONS, STANDARD_CATALOG, WIFI_LINK, createRunner, factsOf, ruleOf, scopeOf } from "@mark1russell7/netdiag";
import { realClock } from "@mark1russell7/algebra/clock";
import { commandHost, wifiProbe, type CommandRunner, type ToolRunOptions } from "@mark1russell7/netdiag/tools";
import { runCommand } from "@procedures/shell/command";
import { fakeToolHost } from "@netdiag/fixtures";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { networksHost } from "./agent.ts";
import { KERNEL_CASES, KERNEL_REFERENCE_NAME, KERNEL_TARGET_NAME, kernelZone } from "./cases.ts";
import { HOST_CASES, HOST_OPEN_ACTIONS, RESOLVER_SIBLING, hostFault, hostTopology, hostWorlds, type HostCase } from "./hosts.ts";
import { HOST_PING_COUNT, NETWORKS_PATH, hostPlan, supplicantNetworks } from "./host-world.ts";
import { agentArgs, parseAgentArgs } from "./protocol.ts";

// The parts of the host cases that operate with no Docker. CI starts the worlds (lab-kernel.yml).

const caseOf = (id: string): HostCase => HOST_CASES.find((each) => each.id === id)!;
const LIST = "network id / ssid / bssid / flags\n0\tlab\tany\t[TEMP-DISABLED]\n";

describe("the host cases", () => {
  it("have one case or more for each host fault, with a class and an action rule of the catalog", () => {
    const ids = [...KERNEL_CASES, ...HOST_CASES].map((each) => each.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(HOST_CASES.map((each) => each.truth))).toEqual(
      new Set(["none", "interface.down", "address.conflict", "resolver.slow", "resolver.down", "dhcp.none", "ipv6.broken", "clock.wrong", "wifi.weak", "wifi.busy", "wifi.refused"]),
    );
    const classes = new Set(STANDARD_CATALOG.hypotheses.map((each) => each.id));
    for (const each of HOST_CASES) {
      expect(classes.has(each.truth), each.id).toBe(true);
      expect(() => ruleOf(STANDARD_ACTIONS, each.truth, each.variant?.reach, each.variant?.degree), each.id).not.toThrow();
    }
    for (const open of HOST_OPEN_ACTIONS) expect(HOST_CASES.map((each) => each.truth)).toContain(open.hypothesis);
  });

  it("pick each fault of the harness from its topology, but the two forms of a lease with no router", () => {
    const picked = HOST_CASES.flatMap((each) => [0, 1].map((round) => hostFault(each, HOST_TOPOLOGIES[each.topology], round))).filter((fault) => fault !== null);
    const all = HOST_TOPOLOGY_NAMES.flatMap((name) => (HOST_TOPOLOGIES[name].faults ?? []).map((timed) => timed.fault));
    const rest = all.filter((fault) => !picked.includes(fault));
    expect(rest.map((fault) => (fault.kind === "lease" ? fault.form : fault.kind))).toEqual(["no-router", "dead-router"]);
  });

  it("take the two offsets of the clock in turn, and give no fault for the controls", () => {
    const offsets = [0, 1, 2].map((round) => hostFault(caseOf("clock.in-dates"), HOST_TOPOLOGIES.clock, round));
    expect(offsets.map((fault) => fault?.kind === "clock" && Math.sign(fault.offset.value))).toEqual([1, -1, 1]);
    expect(hostFault(caseOf("host.none"), HOST_TOPOLOGIES.address, 0)).toBeNull();
    expect(hostFault(caseOf("radio.none"), HOST_TOPOLOGIES.radio, 0)).toBeNull();
  });

  it("refuse a topology that lost the fault of a case", () => {
    expect(() => hostFault(caseOf("resolver.slow"), HOST_TOPOLOGIES.link, 0)).toThrow("has no fault for the case resolver.slow");
  });

  it("share a world when they have one topology and one life of the certificates", () => {
    const worlds = hostWorlds();
    expect(worlds.flatMap((world) => world.cases)).toHaveLength(HOST_CASES.length);
    expect(new Set(worlds.map((world) => world.plan.topology))).toEqual(new Set(HOST_TOPOLOGY_NAMES));
    expect(worlds.filter((world) => world.plan.topology === "clock").map((world) => world.plan.life)).toEqual(["year", "day"]);
  });

  it("leave the timed faults and the resolver out of the topology, and keep each other part", () => {
    expect(hostTopology(HOST_TOPOLOGIES.resolver).host).not.toHaveProperty("siblings");
    for (const name of HOST_TOPOLOGY_NAMES) {
      const own = hostTopology(HOST_TOPOLOGIES[name]);
      expect(own.faults, name).toBeUndefined();
      expect(own.hops, name).toEqual(HOST_TOPOLOGIES[name].hops);
      if (name !== "resolver") expect(own.host, name).toEqual(HOST_TOPOLOGIES[name].host);
      expect((own.host?.siblings ?? []).map((sibling) => sibling.name)).not.toContain(RESOLVER_SIBLING);
    }
  });
});

describe("the plan of a host case", () => {
  const addresses = { target: "172.20.0.2", reference: "172.20.0.3", resolver: "172.20.0.4", gateway: "172.21.0.1" };

  it("grants the address of the client, and reads the Wi-Fi link only in the world with a radio", () => {
    const plain = hostPlan(addresses, "172.21.0.2", false);
    expect(plain.grants).toContain("172.21.0.2/32");
    expect(plain).toMatchObject({ pingCount: HOST_PING_COUNT, wifi: false });
    expect(parseAgentArgs(agentArgs(plain))).toEqual(plain);
    const radio = hostPlan(addresses, "172.21.0.2", true);
    expect(radio).toMatchObject({ wifi: true, networks: NETWORKS_PATH });
    expect(parseAgentArgs(agentArgs(radio))).toEqual(radio);
  });

  it("has the IPv6 addresses of the servers in the scope and in the zone of a world with IPv6", () => {
    const ipv6 = { target: "fd00:1::2", reference: "fd00:1::3" };
    expect(hostPlan({ ...addresses, ipv6 }, "172.21.0.2", false).grants).toEqual(expect.arrayContaining(["fd00:1::2/128", "fd00:1::3/128"]));
    expect(kernelZone({ ...addresses, ipv6 })).toEqual({
      [KERNEL_TARGET_NAME]: { rcode: 0, a: [addresses.target], aaaa: ["fd000001000000000000000000000002"] },
      [KERNEL_REFERENCE_NAME]: { rcode: 0, a: [addresses.reference], aaaa: ["fd000001000000000000000000000003"] },
    });
    expect(kernelZone(addresses)[KERNEL_TARGET_NAME]).toEqual({ rcode: 0, a: [addresses.target] });
    expect(() => kernelZone({ ...addresses, ipv6: { ...ipv6, target: addresses.target } })).toThrow(RangeError);
  });
});

describe("the networks of the supplicant", () => {
  let folder: string;
  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), "netdiag-networks-"));
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  const docker = (answers: Readonly<Record<string, string>>, calls: string[] = []): CommandRunner => (command, options) => {
    calls.push([command, ...options.args].join(" "));
    if (options.args[0] === "ps") return Promise.resolve({ exitCode: 0, stdout: `${Object.keys(answers).join("\n")}\n`, stderr: "" });
    const stdout = answers[options.args[1] ?? ""] ?? "";
    return Promise.resolve({ exitCode: stdout === "" ? 1 : 0, stdout, stderr: "" });
  };

  it("come from the one container of the lab that has the supplicant", async () => {
    const calls: string[] = [];
    await expect(supplicantNetworks(docker({ a1: "", b2: "Failed to connect\n", c3: LIST }, calls))).resolves.toBe(LIST);
    expect(calls).toEqual(["docker ps --quiet --filter label=org.testcontainers=true", ...["a1", "b2", "c3"].map((id) => `docker exec ${id} wpa_cli -i wlan0 list_networks`)]);
  });

  it("give an error when no container has it, so the case has no read and no silent miss", async () => {
    await expect(supplicantNetworks(docker({ a1: "" }))).rejects.toThrow("No container of the lab has the supplicant");
    await expect(supplicantNetworks(() => Promise.resolve({ exitCode: 1, stdout: "", stderr: "no daemon" }))).rejects.toThrow("no daemon");
  });

  it("reach the Wi-Fi probe of the agent from the file, and each other command goes to the host", async () => {
    const path = join(folder, "networks.txt");
    writeFileSync(path, LIST);
    const real = commandHost(runCommand, "linux");
    const fake = fakeToolHost<ToolRunOptions>("linux", [
      [(args, command) => command === "iw" && args.join(" ") === "dev", { exitCode: 0, stdout: "phy#1\n\tInterface wlan0\n\t\ttype managed\n", stderr: "" }],
      [(args, command) => command === "iw" && args.at(-1) === "link", { exitCode: 0, stdout: "Not connected.\n", stderr: "" }],
      [(args, command) => command === "iw" && args[0] === "--version", { exitCode: 0, stdout: "iw version 6.9\n", stderr: "" }],
    ]);
    const host = networksHost({ platform: "linux", run: (command, args, options) => (command === "cat" ? real.run(command, args, options) : fake.run(command, args, options)) }, path);
    const scope = scopeOf([]);
    if (scope.tag === "err") throw new Error("no scope");
    const outcome = await createRunner({ scope: scope.value, clock: realClock }).run(wifiProbe(host), {});
    expect(outcome.status).toBe("done");
    const [fact] = outcome.status === "done" ? factsOf(WIFI_LINK, outcome.facts) : [];
    expect(fact?.value).toMatchObject({ refused: true });
  });
});
