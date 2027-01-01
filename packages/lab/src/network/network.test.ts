import { existsSync } from "node:fs";
import { get } from "node:https";
import type { NetworkLab, NetworkLabOptions } from "@mark1russell7/harness";
import { hostAddresses, networkProblems } from "@mark1russell7/harness";
import { STANDARD_CATALOG } from "@mark1russell7/netdiag";
import { authority, type Authority } from "@netdiag/fixtures";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signsOf } from "../cases.ts";
import { KERNEL_REFERENCE_NAME, KERNEL_TARGET_NAME } from "../kernel/cases.ts";
import { parseHttpsArgs, startHttps, type HttpsHost } from "../kernel/https.ts";
import { parseAgentArgs } from "../kernel/protocol.ts";
import { parseZoneArg } from "../kernel/resolver.ts";
import type { KernelTrust } from "../kernel/world.ts";
import { FAILING_HOST, GATEWAY_ADDRESS, LAB_NETWORK, NETWORK_CASES, SITE_NAMES, TARGET_SITES, addressOfHost, faultSteps, networkPlan, networkWith, networkZone, type NetworkCase } from "./cases.ts";
import { agentEvents, hostCommandsOf, listensOn, networkTrust, startNetworkRound, visitNetwork, withLayer, type CaseLab, type LayerParts, type OpenNetwork } from "./world.ts";

// The parts of the network lab that operate with no Docker. CI opens the networks. No assertion examines a time.

const caseOf = (id: string): NetworkCase => NETWORK_CASES.find((each) => each.id === id)!;
const DONE = '{"ev":"done","t":1}\n';

let ca: Authority;
let trust: KernelTrust;
beforeAll(async () => {
  ca = await authority("netdiag network lab test root");
  trust = await networkTrust(ca);
});

describe("the network cases", () => {
  it("have different ids, a hypothesis of the catalog as the truth, and signs with values of the catalog", () => {
    expect(new Set(NETWORK_CASES.map((each) => each.id)).size).toBe(NETWORK_CASES.length);
    const ids = new Set(STANDARD_CATALOG.hypotheses.map((each) => each.id));
    for (const labCase of NETWORK_CASES) {
      expect(ids.has(labCase.truth), labCase.id).toBe(true);
      expect(labCase.signs.length, labCase.id).toBeGreaterThan(0);
      for (const sign of labCase.signs.flatMap(signsOf)) expect(STANDARD_CATALOG.features.get(sign.feature)?.values, `${labCase.id} ${sign.feature}`).toContain(sign.value);
    }
  });

  it("each have one cause: a fault of the network, a name or a resolver", () => {
    for (const labCase of NETWORK_CASES) {
      const causes = [labCase.fault ?? undefined, labCase.name, labCase.resolver].filter((each) => each !== undefined);
      expect(causes.length, labCase.id).toBe(labCase.id === "none" ? 0 : 1);
    }
  });

  it("ask only names with an entry in the zone, and only the missing name has none", () => {
    const zone = networkZone();
    const names = NETWORK_CASES.map((each) => each.name ?? KERNEL_TARGET_NAME);
    expect(names.filter((name) => zone[name] === undefined)).toEqual([SITE_NAMES.missing]);
  });
});

describe("the network", () => {
  it("is a network that the harness can open, with the second resolver behind the last router", () => {
    const network = networkWith("netdiag-lab:test", hostCommandsOf(trust));
    expect(networkProblems(network)).toEqual([]);
    expect(Object.keys(hostAddresses(network)).sort()).toEqual(["client", FAILING_HOST, "reference", "resolver", "target"]);
    expect(network.links.at(-1)?.ends.map((end) => end.node)).toEqual(["r3", FAILING_HOST]);
    for (const node of network.nodes) expect(node.image, node.name).toBe(node.kind === "router" ? undefined : "netdiag-lab:test");
    expect(() => networkWith("netdiag-lab:test", {})).toThrow("client has no command");
  });

  it("gives each host a command with no space in an argument, because containerlab divides it there", () => {
    for (const [host, command] of Object.entries(hostCommandsOf(trust))) for (const word of command) expect(word, host).not.toMatch(/\s|^$/);
  });

  it("has only its own hosts and the gateway in the scope of each case", () => {
    const own = [...Object.entries(hostAddresses(LAB_NETWORK)).flatMap(([name, address]) => (name === "client" ? [] : [`${address}/32`])), `${GATEWAY_ADDRESS}/32`].sort();
    for (const labCase of NETWORK_CASES) expect([...networkPlan(labCase).grants].sort(), labCase.id).toEqual(own);
    expect(GATEWAY_ADDRESS).toBe("198.18.1.2");
  });
});

describe("faultSteps", () => {
  const inject = (...words: string[]): string[] => ["/opt/harness/inject", ...words];
  const client = "198.18.1.1";

  it("gives each fault the rule of the injector at its node, and the lift of that rule", () => {
    const target = addressOfHost("target");
    expect(faultSteps(caseOf("filter.drop").fault)).toEqual([{ node: "target", on: inject("blackhole", client), off: inject("clear", client) }]);
    expect(faultSteps(caseOf("filter.icmp").fault)).toEqual([{ node: "target", on: inject("blackhole", client, "--protocol", "icmp"), off: inject("clear", client, "--protocol", "icmp") }]);
    expect(faultSteps(caseOf("filter.reset").fault)).toEqual([{ node: "target", on: inject("rst", client, "--handshake", "pass"), off: inject("clear-rst", client, "--handshake", "pass") }]);
    const down = ["--direction", "out", "--protocol", "all", "--code", "host", "--via", "eth2"];
    expect(faultSteps(caseOf("host.down").fault)).toEqual([{ node: "r3", on: inject("reject", target, ...down), off: inject("clear-reject", target, ...down) }]);
    expect(faultSteps(caseOf("gateway.down").fault)).toEqual([{ node: "r1", on: inject("silence"), off: inject("clear-silence") }]);
    expect(faultSteps(caseOf("resolver.slow").fault)).toEqual([{ node: "resolver", on: inject("netem", "eth1", "delay", "500ms"), off: inject("clear-netem", "eth1") }]);
    expect(faultSteps(caseOf("none").fault)).toEqual([]);
  });

  it("turns the offload off on the path of the two servers before the MTU drop", () => {
    const steps = faultSteps(caseOf("path.mtu").fault);
    const peers = `${addressOfHost("target")},${addressOfHost("reference")}`;
    expect(steps.at(-1)).toEqual({ node: "r2", on: inject("mtu", peers, "--protocol", "all", "--above", "1200", "--via", "eth2"), off: inject("clear-mtu", peers, "--protocol", "all", "--above", "1200", "--via", "eth2") });
    const offload = steps.slice(0, -1);
    expect(offload.map((step) => step.node)).toEqual(["target", "reference", "r3", "r3", "r3", "r2"]);
    for (const step of offload) expect([step.on.at(1), step.on.at(-1), step.off.at(-1)]).toEqual(["offload", "off", "on"]);
  });

  it("refuses a link that is not on the node", () => {
    expect(() => faultSteps({ kind: "netem", node: "target", link: "access", spec: "loss 20%" })).toThrow("has no end of the link access");
  });
});

/** This lab keeps the calls of a visit. `fails` gives the command that gives an error. */
function fakeLab(stdout: string, fails: (argv: readonly string[]) => boolean = () => false): { readonly lab: CaseLab; readonly calls: string[] } {
  const calls: string[] = [];
  const lab: CaseLab = {
    tool: (node, argv) => {
      calls.push(`${node}: ${argv.join(" ")}`);
      return fails(argv) ? Promise.reject(new Error("the command failed")) : Promise.resolve("");
    },
    run: (node, argv) => {
      calls.push(`${node}: agent`);
      return fails(argv) ? Promise.reject(new Error("the agent did not end")) : Promise.resolve({ argv, stdout, stderr: "", code: 0 });
    },
  };
  return { lab, calls };
}

describe("visitNetwork", () => {
  const forget = ["reference", "target", "client"].map((node) => `${node}: ip tcp_metrics flush all`);

  it("makes each fault, starts the agent, and removes each change in the opposite sequence", async () => {
    for (const labCase of NETWORK_CASES) {
      const { lab, calls } = fakeLab(DONE);
      expect((await visitNetwork(lab, labCase)).status, labCase.id).toBe("visited");
      const steps = faultSteps(labCase.fault);
      expect(calls, labCase.id).toEqual([
        ...steps.map((step) => `${step.node}: ${step.on.join(" ")}`),
        "client: agent",
        ...[...steps].reverse().map((step) => `${step.node}: ${step.off.join(" ")}`),
        ...forget,
      ]);
    }
  });

  it("removes the fault after an agent that does not end, and also a change whose command failed", async () => {
    const late = fakeLab(DONE, (argv) => argv[0] === "node");
    expect(await visitNetwork(late.lab, caseOf("filter.drop"))).toEqual({ status: "no-visit", reason: "The case did not end: the agent did not end" });
    expect(late.calls).toContain("target: /opt/harness/inject clear 198.18.1.1");
    const broken = fakeLab(DONE, (argv) => argv[1] === "mtu");
    expect((await visitNetwork(broken.lab, caseOf("path.mtu"))).status).toBe("no-visit");
    expect(broken.calls.some((call) => call.includes("clear-mtu"))).toBe(true);
    expect(broken.calls.filter((call) => call.endsWith(" on"))).toHaveLength(6);
    expect(broken.calls).not.toContain("client: agent");
  });

  it("gives no visit when a change stays, and still removes the other changes", async () => {
    const { lab, calls } = fakeLab(DONE, (argv) => argv[1] === "clear-mtu");
    const left: string[] = [];
    const visit = await visitNetwork(lab, caseOf("path.mtu"), (text) => left.push(text));
    expect(visit).toMatchObject({ status: "no-visit", reason: expect.stringContaining("clear-mtu") as string });
    expect(left).toEqual([expect.stringContaining("clear-mtu")]);
    expect(calls.filter((call) => call.endsWith(" on"))).toHaveLength(6);
  });

  it("gives a problem for an agent with no last line and for a line that is not JSON", async () => {
    const { lab } = fakeLab("Killed\n");
    const visit = await visitNetwork(lab, caseOf("none"));
    expect(visit).toMatchObject({ status: "visited", problems: [expect.stringContaining("Killed"), expect.stringContaining("its exit code is 0")] });
    expect(agentEvents('{"ev":"done"}\n\n[1]\n')).toEqual([{ ev: "done" }, { ev: "not a line of the agent: [1]" }]);
  });
});

describe("the plan of a case", () => {
  it("has the name and the resolver of the case, and the agent reads it back from its arguments", async () => {
    for (const labCase of NETWORK_CASES) {
      let args: readonly string[] = [];
      const lab: CaseLab = { tool: () => Promise.resolve(""), run: (_node, argv) => ((args = argv), Promise.resolve({ argv, stdout: DONE, stderr: "", code: 0 })) };
      await visitNetwork(lab, labCase);
      const plan = parseAgentArgs(args.slice(2));
      expect(plan, labCase.id).toEqual(networkPlan(labCase));
      expect(plan.target, labCase.id).toBe(labCase.name ?? KERNEL_TARGET_NAME);
      expect(plan.resolver, labCase.id).toBe(addressOfHost(labCase.resolver === "failing" ? FAILING_HOST : "resolver"));
      expect(plan.references).toEqual([KERNEL_REFERENCE_NAME]);
    }
  });
});

describe("startNetworkRound", () => {
  const TCP = "  sl  local_address rem_address   st\n   0: 00000000:01BB 00000000:0000 0A 00000000:00000000\n";
  const UDP = "  sl  local_address rem_address   st\n   0: 00000000:0035 00000000:0000 07 00000000:00000000\n";

  it("reads a socket that waits on a port from the tables of the kernel", () => {
    expect(listensOn(TCP, "tcp", 443)).toBe(true);
    expect(listensOn(UDP, "udp", 53)).toBe(true);
    expect(listensOn(TCP, "tcp", 444)).toBe(false);
    expect(listensOn(TCP.replace(" 0A ", " 01 "), "tcp", 443)).toBe(false);
    expect(listensOn("", "udp", 53)).toBe(false);
  });

  const roundOf = (code: number, fails: (argv: readonly string[]) => boolean = () => false): { readonly open: (options: NetworkLabOptions) => Promise<NetworkLab>; readonly events: string[] } => {
    const events: string[] = [];
    return {
      events,
      open: (options) => {
        events.push(`open ${options.network.name} at ${options.code.commit}`);
        const lab: Pick<NetworkLab, "run" | "tool" | "close"> = {
          tool: (node, argv) => (events.push(`${node} ${argv.at(-1)}`), fails(argv) ? Promise.reject(new Error("the command failed")) : Promise.resolve(argv.at(-1) === "/proc/net/udp" ? UDP : TCP)),
          run: (node, argv) => (events.push(`${node} writes ${argv[3]}`), Promise.resolve({ argv, stdout: DONE, stderr: "no space", code })),
          close: () => (events.push("close"), Promise.resolve()),
        };
        return Promise.resolve(lab as NetworkLab);
      },
    };
  };

  it("waits for each program, writes the lab root into the client, and closes the network", async () => {
    const { open, events } = roundOf(0);
    const round = await startNetworkRound(open, trust, "netdiag-lab:test", "abc");
    await round.close();
    expect(events).toEqual(["open diagnosis at abc", "target /proc/net/tcp", "reference /proc/net/tcp", "resolver /proc/net/udp", "failing /proc/net/udp", "client writes /tmp/netdiag-lab-root.pem", "close"]);
  });

  it("gives no visit for each later case of the round after a change that stays", async () => {
    const { open, events } = roundOf(0, (argv) => argv[1] === "clear");
    const round = await startNetworkRound(open, trust, "netdiag-lab:test", "abc");
    expect((await round.visit(caseOf("none"))).status).toBe("visited");
    expect(await round.visit(caseOf("filter.drop"))).toMatchObject({ status: "no-visit", reason: expect.stringContaining("did not remove each change") as string });
    const before = events.length;
    expect(await round.visit(caseOf("none"))).toMatchObject({ status: "no-visit", reason: expect.stringContaining("A case before this one left a change") as string });
    expect(events).toHaveLength(before);
  });

  it("closes the network when its start fails", async () => {
    const { open, events } = roundOf(1);
    await expect(startNetworkRound(open, trust, "netdiag-lab:test", "abc")).rejects.toThrow("did not write the lab root: no space");
    expect(events.at(-1)).toBe("close");
  });
});

describe("withLayer", () => {
  const openE3: OpenNetwork = () => Promise.reject(new Error("E3"));
  const openE2: OpenNetwork = () => Promise.reject(new Error("E2"));
  const partsOf = (stop: () => Promise<void>): { readonly parts: LayerParts; readonly folders: string[]; readonly warnings: string[] } => {
    const folders: string[] = [];
    const warnings: string[] = [];
    const startE2: LayerParts["startE2"] = (folder) => (folders.push(folder), Promise.resolve({ open: openE2, stop }));
    return { parts: { openE3, startE2, warn: (text) => warnings.push(text) }, folders, warnings };
  };

  it("gives the work the opener of its layer, and makes a cluster only for E2", async () => {
    const { parts, folders } = partsOf(() => Promise.resolve());
    expect(await withLayer("E3", (open) => Promise.resolve(open === openE3), parts)).toBe(true);
    expect(folders).toEqual([]);
    expect(await withLayer("E2", (open) => Promise.resolve(open === openE2), parts)).toBe(true);
    expect(folders).toHaveLength(1);
  });

  it("deletes the cluster and the folder of its kubeconfig after work that fails", async () => {
    let stops = 0;
    const { parts, folders } = partsOf(() => ((stops += 1), Promise.resolve()));
    const work = (): Promise<never> => (expect(existsSync(folders[0]!)).toBe(true), Promise.reject(new Error("the work failed")));
    await expect(withLayer("E2", work, parts)).rejects.toThrow("the work failed");
    expect([stops, existsSync(folders[0]!)]).toEqual([1, false]);
  });

  it("keeps the result of the work when the cluster stays, and gives a warning", async () => {
    const { parts, folders, warnings } = partsOf(() => Promise.reject(new Error("no reply of Docker")));
    expect(await withLayer("E2", () => Promise.resolve("the reads"), parts)).toBe("the reads");
    expect(warnings).toEqual(["The lab did not delete its kind cluster: no reply of Docker"]);
    expect(existsSync(folders[0]!)).toBe(false);
  });
});

describe("the programs of the hosts", () => {
  let host: HttpsHost;
  beforeAll(async () => {
    // the command of the target, as the host reads it
    host = await startHttps({ ...parseHttpsArgs(hostCommandsOf(trust)["target"]!.slice(2)), port: 0 }, "127.0.0.1");
  });
  afterAll(() => host.close());

  /** This function asks the host for a site, and gives the status and the field `location`, or the code of the error. */
  const ask = (name: string, limitMs = 10_000): Promise<string> =>
    new Promise((resolve) => {
      const request = get({ host: "127.0.0.1", port: host.port, servername: name, headers: { host: name }, ca: ca.cert, agent: false, timeout: limitMs }, (response) => {
        response.resume();
        resolve(`${response.statusCode} ${response.headers.location ?? "-"}`);
      });
      request.on("timeout", () => request.destroy(Object.assign(new Error("no reply"), { code: "TIMEOUT" })));
      request.on("error", (error: NodeJS.ErrnoException) => resolve(error.code ?? error.message));
    });

  it("give each site its fault, and the healthy name the status 200", async () => {
    expect(await ask(KERNEL_TARGET_NAME)).toBe("200 -");
    // the slow site replies, but not before a limit that is shorter than its delay
    expect(await ask(SITE_NAMES.slow, 300)).toBe("TIMEOUT");
    expect(await ask(SITE_NAMES.slow)).toBe("200 -");
    expect(await ask(SITE_NAMES.error)).toBe("503 -");
    expect(await ask(SITE_NAMES.limit)).toBe("429 -");
    expect(await ask(SITE_NAMES.loop)).toBe("302 /");
    expect(await ask(SITE_NAMES.other)).toBe("ERR_TLS_CERT_ALTNAME_INVALID");
    expect(await ask(SITE_NAMES.stalled, 300)).toBe("TIMEOUT");
  });

  it("read their own arguments back, and refuse a table of sites that is not valid", () => {
    const read = parseHttpsArgs(hostCommandsOf(trust)["target"]!.slice(2));
    expect(read).toEqual({ port: 443, ...trust.target, address: "0.0.0.0", sites: TARGET_SITES });
    const withSites = (json: string): readonly string[] => ["443", "a", "b", "0.0.0.0", Buffer.from(json).toString("base64")];
    expect(() => parseHttpsArgs(withSites("{"))).toThrow("are not JSON");
    for (const json of ["[]", "1", "null", '{"a.test":1}']) expect(() => parseHttpsArgs(withSites(json)), json).toThrow("are not a table of sites");
  });

  it("give the two resolvers the zones of the cases", () => {
    const commands = hostCommandsOf(trust);
    const zone = parseZoneArg(commands["resolver"]!.at(-1));
    expect(zone).toEqual(networkZone());
    const failing = parseZoneArg(commands[FAILING_HOST]!.at(-1));
    expect([failing[KERNEL_TARGET_NAME], failing[KERNEL_REFERENCE_NAME]]).toEqual([{ rcode: 2 }, { rcode: 2 }]);
  });
});
