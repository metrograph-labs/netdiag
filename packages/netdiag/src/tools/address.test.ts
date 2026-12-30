import { fakeClock } from "@mark1russell7/algebra/clock";
import { fakeToolHost, type FakeRule } from "@netdiag/fixtures";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createRunner, IP_ADDRESS, IP_DUPLICATE, isFactOf, scopeOf, type Grant } from "../index.ts";
import { addressProbe, arpingCommand, duplicateProbe, ownAddressOf, readAddresses, readArping, type ToolRaw, type ToolRunOptions } from "./index.ts";

// The JSON follows `ip -j -d addr show` of iproute2 6.1, and the text follows `arping -D` of iputils 20221126.

const raw = (command: string, stdout: string, more: Partial<ToolRaw> = {}): ToolRaw => ({ platform: "linux", command, args: [], start: 0, end: 5, exitCode: 0, stdout, stderr: "", ...more });

const LO = { ifname: "lo", flags: ["LOOPBACK", "UP", "LOWER_UP"], link_type: "loopback", addr_info: [{ family: "inet", local: "127.0.0.1", prefixlen: 8, scope: "host" }] };
const FE80 = { family: "inet6", local: "fe80::1", prefixlen: 64, scope: "link" };
const eth = (flags: readonly string[], ...addresses: readonly (readonly [string, number])[]) => ({
  ifname: "eth0",
  flags,
  link_type: "ether",
  addr_info: [...addresses.map(([local, prefixlen]) => ({ family: local.includes(":") ? "inet6" : "inet", local, prefixlen, scope: "global" })), FE80],
});
const UP = ["BROADCAST", "UP", "LOWER_UP"];
const table = (...entries: readonly unknown[]): ToolRaw => raw("ip", JSON.stringify([LO, ...entries]));

describe("the read of the addresses", () => {
  it("gives the state of the interfaces, and the link comes before the addresses", () => {
    const state = (entry: unknown, gateway?: string): string => readAddresses(table(entry), { gateway }).state;
    expect(state(eth(UP, ["192.0.2.9", 24]), "192.0.2.1")).toBe("assigned");
    expect(state(eth(UP))).toBe("missing");
    expect(state(eth(UP), "192.0.2.1")).toBe("missing");
    // A computer with no lease gives itself an address of the class link-local (RFC 3927).
    expect(state(eth(UP, ["169.254.7.7", 16]))).toBe("missing");
    // A link set down keeps its address, and an interface with no cable is UP with no LOWER_UP.
    expect(state(eth(["BROADCAST"], ["192.0.2.9", 24]), "192.0.2.1")).toBe("no-link");
    expect(state(eth(["BROADCAST", "UP"], ["192.0.2.9", 24]))).toBe("no-link");
    // An address in a different network than the network of the gateway is still an address.
    expect(state(eth(UP, ["198.51.100.9", 24]), "192.0.2.1")).toBe("assigned");
    // A router gives an IPv6 address with no DHCP server. The IPv4 gateway still needs an IPv4 address.
    expect(state(eth(UP, ["2001:db8:1::20", 64]), "192.0.2.1")).toBe("missing");
    expect(state(eth(UP, ["2001:db8:1::20", 64]))).toBe("assigned");
  });

  it("gives a missing address when only another network has one", () => {
    const bridge = { ifname: "br0", flags: UP, link_type: "ether", addr_info: [{ family: "inet", local: "10.9.0.1", prefixlen: 24, scope: "global" }] };
    expect(readAddresses(table(eth(UP), bridge), { gateway: "192.0.2.1" }).state).toBe("missing");
    expect(readAddresses(table(eth(UP, ["192.0.2.9", 24]), bridge), { gateway: "192.0.2.1" }).state).toBe("assigned");
  });

  it("does not count a tunnel or the bridge of a container program, because they go to no network outside", () => {
    const of = (ifname: string, kind: string | undefined, address?: string, master?: string): unknown => ({
      ifname,
      flags: UP,
      link_type: "ether",
      ...(kind === undefined ? {} : { linkinfo: { info_kind: kind } }),
      ...(master === undefined ? {} : { master }),
      addr_info: address === undefined ? [] : [{ family: "inet", local: address, prefixlen: 24, scope: "global" }],
    });
    const stateOf = (gateway: string | undefined, ...entries: readonly unknown[]): string => readAddresses(table(...entries), { gateway }).state;
    const docker = [of("docker0", "bridge", "172.17.0.1"), of("veth1", "veth", undefined, "docker0")];
    const tunnel = of("tun0", "tun", "10.8.0.2");
    // The network card has a link and no lease. The other interfaces keep their addresses.
    expect(stateOf(undefined, of("eth0", undefined), ...docker, tunnel)).toBe("missing");
    expect(stateOf("192.0.2.1", of("eth0", undefined), ...docker, tunnel)).toBe("missing");
    expect(stateOf(undefined, of("eth0", undefined, "192.0.2.9"), ...docker)).toBe("assigned");
    // The network card has no cable.
    expect(stateOf("192.0.2.1", eth(["BROADCAST", "UP"]), ...docker, tunnel)).toBe("no-link");
    // A tunnel with the gateway counts. A bridge with a network card as its port counts. The one `veth` of a container counts.
    expect(stateOf("10.8.0.1", eth(["BROADCAST", "UP"]), tunnel)).toBe("assigned");
    expect(stateOf(undefined, of("br0", "bridge", "192.0.2.9"), of("eth0", undefined, undefined, "br0"))).toBe("assigned");
    expect(stateOf(undefined, of("eth0", "veth", "192.0.2.9"))).toBe("assigned");
    for (const gateway of [undefined, "192.0.2.1", "10.8.0.1"]) expect(IP_ADDRESS.check(readAddresses(table(of("eth0", undefined), ...docker, tunnel), { gateway }))).toBe(true);
  });

  it("gives a value of the kind for each table", () => {
    const flags = fc.subarray([...UP]);
    const address = fc.constantFrom<readonly [string, number]>(["192.0.2.9", 24], ["10.1.2.3", 8], ["169.254.1.1", 16], ["2001:db8::9", 64]);
    fc.assert(
      fc.property(fc.array(fc.tuple(flags, fc.array(address, { maxLength: 3 })), { maxLength: 4 }), fc.constantFrom(undefined, "192.0.2.1", "2001:db8::1"), (entries, gateway) => {
        const value = readAddresses(table(...entries.map(([each, list]) => eth(each, ...list))), { gateway });
        expect(IP_ADDRESS.check(value)).toBe(true);
        const own = ownAddressOf(value);
        if (own !== undefined) expect(value.state).toBe("assigned");
      }),
    );
  });

  it("throws for a command that failed and for output that is not JSON", () => {
    expect(() => readAddresses(raw("ip", "", { error: "spawn ip ENOENT" }))).toThrow("did not start");
    expect(() => readAddresses(raw("ip", "", { timedOut: true }))).toThrow("time limit");
    expect(() => readAddresses(raw("ip", "", { exitCode: 1, stderr: "Option \"-j\" is unknown\n" }))).toThrow("unknown");
    expect(() => readAddresses(raw("ip", "1: lo: <LOOPBACK>\n"))).toThrow("JSON");
  });

  it("gives the own address in the network of the gateway", () => {
    const value = readAddresses(table(eth(UP, ["198.51.100.4", 24], ["192.0.2.9", 24])), { gateway: "192.0.2.1" });
    expect(ownAddressOf(value)).toEqual({ address: "192.0.2.9", interface: "eth0" });
    expect(ownAddressOf(readAddresses(table(eth(UP, ["192.0.2.9", 24]))))).toBeUndefined();
    expect(ownAddressOf(readAddresses(table(eth(UP, ["2001:db8::9", 64])), { gateway: "2001:db8::1" }))).toBeUndefined();
  });
});

describe("the search for a duplicate address", () => {
  const input = { address: "192.0.2.9", interface: "eth0" };

  it("gives the MAC address of the other host, none, or an error", () => {
    const text = (answers: string, count: number): string => `ARPING 192.0.2.9 from 0.0.0.0 eth0\n${answers}Sent 2 probes (2 broadcast(s))\nReceived ${count} response(s)\n`;
    expect(readArping(raw("arping", text("Unicast reply from 192.0.2.9 [02:42:AC:11:00:09]  0.612ms\n", 1), { exitCode: 1 }), input)).toEqual({ ...input, outcome: "found", mac: "02:42:ac:11:00:09" });
    expect(readArping(raw("arping", text("", 0)), input)).toEqual({ ...input, outcome: "none" });
    expect(readArping(raw("arping", "", { exitCode: 2, stderr: "arping: socket: Operation not permitted\n" }), input)).toEqual({ ...input, outcome: "error", detail: "arping: socket: Operation not permitted" });
    expect(readArping(raw("arping", "", { error: "spawn arping ENOENT" }), input).outcome).toBe("error");
    expect(readArping(raw("arping", "", { timedOut: true }), input).outcome).toBe("error");
  });

  it("refuses an address and a name that are not of an IPv4 interface", () => {
    expect(arpingCommand(input).args).toEqual(["-D", "-c", "2", "-w", "3", "-I", "eth0", "192.0.2.9"]);
    expect(() => arpingCommand({ ...input, address: "2001:db8::9" })).toThrow(TypeError);
    for (const name of ["", "-f", "a b", "a/b", "sixteen-letters-"]) expect(() => arpingCommand({ ...input, interface: name })).toThrow(TypeError);
  });
});

describe("the two probes", () => {
  const ok = (stdout: string) => ({ exitCode: 0, stdout, stderr: "" });
  const rules: FakeRule[] = [
    [(args, command) => command === "ip" && args[0] === "-V", ok("ip utility, iproute2-6.1.0, libbpf 1.1.2\n")],
    [(_args, command) => command === "ip", ok(JSON.stringify([LO, eth(UP, ["192.0.2.9", 24])]))],
    [(args, command) => command === "arping" && args[0] === "-V", ok("arping from iputils 20221126\n")],
    [(_args, command) => command === "arping", ok("Received 0 response(s)\n")],
  ];
  const runner = (...grants: readonly Grant[]) => {
    const scope = scopeOf(grants);
    if (scope.tag === "err") throw new Error(scope.error.join(" "));
    return createRunner({ scope: scope.value, clock: fakeClock() });
  };

  it("read the addresses with no grant, and search only with a grant of the address", async () => {
    const host = fakeToolHost<ToolRunOptions>("linux", rules);
    const read = await runner().run(addressProbe(host), { gateway: "192.0.2.1" });
    expect(read.status === "done" && read.facts[0] !== undefined && isFactOf(IP_ADDRESS, read.facts[0]) && read.facts[0].value.state).toBe("assigned");
    const calls = host.calls.length;
    const input = { address: "192.0.2.9", interface: "eth0" };
    expect((await runner().run(duplicateProbe(host), input)).status).toBe("refused");
    expect(host.calls).toHaveLength(calls);
    const found = await runner({ kind: "range", cidr: "192.0.2.9/32", basis: "owned" }).run(duplicateProbe(host), input);
    expect(found.status === "done" && found.facts[0] !== undefined && isFactOf(IP_DUPLICATE, found.facts[0]) && found.facts[0].value.outcome).toBe("none");
  });

  it("are not available on another system, and with a tool of another project", async () => {
    const mac = fakeToolHost<ToolRunOptions>("darwin", rules);
    expect(await runner().run(addressProbe(mac), {})).toMatchObject({ status: "unavailable" });
    expect(mac.calls).toEqual([]);
    // The arping of another project has different options and a different output.
    const other = fakeToolHost<ToolRunOptions>("linux", [[() => true, ok("ARPing 2.24, by Thomas Habets\n")]]);
    const scope: Grant = { kind: "range", cidr: "192.0.2.9/32", basis: "owned" };
    expect(await runner(scope).run(duplicateProbe(other), { address: "192.0.2.9", interface: "eth0" })).toMatchObject({ status: "unavailable" });
  });
});
