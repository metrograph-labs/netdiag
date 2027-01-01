import { DIAGNOSIS_NETWORK, addressOf, endAt, faultArgs, hostAddresses, withHost, type FaultOptions, type Network, type NetworkEnd, type NetworkFault, type NetworkNode } from "@mark1russell7/harness";
import type { Sign, SignGroup } from "../cases.ts";
import { KERNEL_PORT, KERNEL_REFERENCE_NAME, KERNEL_TARGET_NAME } from "../kernel/cases.ts";
import type { HttpsSites } from "../kernel/https.ts";
import type { AgentPlan } from "../kernel/protocol.ts";
import type { KernelZone } from "../kernel/resolver.ts";
import { kernelPlan } from "../kernel/world.ts";
import type { CaseBase } from "../run.ts";

// The cases of the network lab. The network is a graph of the harness: a client, three routers in a line, and the
// servers behind the last router. The harness opens one graph on two layers: as containers under containerlab (E3), and
// as pods of a kind cluster (E2). Thus one list of cases gives the bars of the two layers. Each fault is data here, and
// world.ts starts its commands.

/** The layers that the network lab opens. */
export const NETWORK_LAYERS = ["E2", "E3"] as const;
/** A layer that the network lab opens. */
export type NetworkLayer = (typeof NETWORK_LAYERS)[number];

/** The name of the host with the second resolver. It answers `SERVFAIL` for each name, and no program listens on its HTTPS port. */
export const FAILING_HOST = "failing";

/** The network of the lab: the diagnosis network of the harness, and the host of the second resolver behind the last router. */
export const LAB_NETWORK: Network = withHost(DIAGNOSIS_NETWORK, "r3", { name: FAILING_HOST, kind: "host" }, "198.18.7.0/30");

/** The names of the sites with a fault of their own. Each name has the suffix `.test`, as the names of the kernel lab. */
export const SITE_NAMES = {
  missing: "missing.shop.test",
  broken: "broken.shop.test",
  closed: "closed.shop.test",
  other: "other.shop.test",
  stalled: "stalled.shop.test",
  slow: "slow.shop.test",
  error: "error.shop.test",
  limit: "limit.shop.test",
  loop: "loop.shop.test",
} as const;

/** The time that the slow site takes to reply, in milliseconds. It is the time of the slow server of the loopback lab. */
export const SLOW_SITE_MS = 1500;

/** The sites of the target that do not answer with the status 200 at once. */
export const TARGET_SITES: HttpsSites = {
  [SITE_NAMES.stalled]: { stalled: true },
  [SITE_NAMES.slow]: { delayMs: SLOW_SITE_MS },
  [SITE_NAMES.error]: { status: 503 },
  [SITE_NAMES.limit]: { status: 429 },
  [SITE_NAMES.loop]: { status: 302, location: "/" },
};

/** The names in the certificate of the target. The name of the case `tls.cert-invalid` is not there. */
export const TARGET_CERTIFICATE_NAMES: readonly string[] = [KERNEL_TARGET_NAME, ...Object.keys(TARGET_SITES)];

/**
 * A fault of a case of the network lab, as data.
 *
 * - `rule`: a rule of the injector of the harness in the namespace of a node. `peer` is the host whose packets it matches.
 *   At a router, `link` gives the side of the rule.
 * - `silence`: a node drops each packet, and its links stay up.
 * - `netem`: `tc netem` on the egress of a node toward a link.
 * - `mtu`: a router drops each packet from the two servers above `above` bytes that comes from a link, with no ICMP message.
 */
export type NetworkCaseFault =
  | { readonly kind: "rule"; readonly fault: Exclude<NetworkFault, "mtu" | "silence">; readonly node: string; readonly link?: string | undefined; readonly peer: string; readonly options?: FaultOptions | undefined }
  | { readonly kind: "silence"; readonly node: string }
  | { readonly kind: "netem"; readonly node: string; readonly link: string; readonly spec: string }
  | { readonly kind: "mtu"; readonly node: string; readonly link: string; readonly above: number };

/** A case of the network lab: a fault of the network, of a name or of a resolver, and the signs of the fault. */
export interface NetworkCase extends CaseBase {
  readonly summary: string;
  readonly fault: NetworkCaseFault | null;
  /** The name that the agent examines. The default is the name of the healthy target. */
  readonly name?: string | undefined;
  /** The value `failing` gives the agent the resolver that answers `SERVFAIL`. */
  readonly resolver?: "failing" | undefined;
}

const sign = (feature: string, value: string, primary = true): Sign => ({ feature, primary, value });
const anyOf = (...signs: Sign[]): SignGroup => ({ anyOf: signs });
const REFERENCE_OK = sign("http.status", "ok", false);

/** The cases of the network lab: a control and nineteen faults. Each case is in each round. */
export const NETWORK_CASES: readonly NetworkCase[] = [
  {
    id: "none",
    truth: "none",
    summary: "The network has no fault. The case finds a fault that a case before it did not remove.",
    fault: null,
    signs: [sign("tcp.connect", "connected"), sign("tls.handshake", "ok"), sign("http.status", "ok"), sign("icmp.reply", "reply")],
  },
  {
    id: "filter.drop",
    truth: "filter.drop",
    summary: "The target drops each packet from the client and to it.",
    fault: { kind: "rule", fault: "blackhole", node: "target", peer: "client" },
    signs: [sign("tcp.connect", "timeout"), sign("icmp.reply", "none")],
  },
  {
    id: "filter.icmp",
    truth: "filter.icmp",
    summary: "The target drops each ICMP packet from the client and to it. TCP works.",
    fault: { kind: "rule", fault: "blackhole", node: "target", peer: "client", options: { protocol: "icmp" } },
    signs: [sign("icmp.reply", "none"), sign("tcp.connect", "connected")],
  },
  {
    id: "filter.reset",
    truth: "filter.reset",
    summary: "The target lets each SYN pass, and resets each later segment from the client. The connect or the TLS handshake gets a reset.",
    fault: { kind: "rule", fault: "rst", node: "target", peer: "client", options: { handshake: "pass" } },
    // the reset has the two forms of the kernel lab: at the connect, or at the TLS handshake
    signs: [anyOf(sign("tcp.connect", "reset"), sign("tls.handshake", "reset")), sign("icmp.reply", "reply")],
  },
  {
    id: "path.loss",
    truth: "path.loss",
    summary: "The target loses 20 % of the packets that it sends. The reference host loses none.",
    variant: { reach: "target", degree: "loss-15" },
    fault: { kind: "netem", node: "target", link: "to-target", spec: "loss 20%" },
    signs: [sign("path.loss", "high"), sign("path.loss", "none", false)],
  },
  {
    id: "path.mtu",
    truth: "path.mtu",
    summary: "The router in the middle drops each packet above 1200 bytes from the two servers, with no ICMP message. Small packets pass.",
    variant: { reach: "shared" },
    fault: { kind: "mtu", node: "r2", link: "transit", above: 1200 },
    signs: [
      sign("tcp.connect", "connected"),
      sign("tls.handshake", "timeout"),
      sign("tls.handshake", "timeout", false),
      sign("path.mtu", "silent"),
      sign("path.mtu", "silent", false),
    ],
  },
  {
    id: "host.down",
    truth: "host.down",
    summary: "The last router answers each packet to the target with an ICMP host unreachable, as a router does for a host that is down.",
    fault: { kind: "rule", fault: "reject", node: "r3", link: "to-target", peer: "target", options: { direction: "out", protocol: "all", code: "host" } },
    signs: [sign("icmp.reply", "unreachable"), sign("tcp.connect", "unreachable"), sign("tcp.connect", "connected", false)],
  },
  {
    id: "gateway.down",
    truth: "gateway.down",
    summary: "The first router drops each packet that it gets, and its links stay up. The DNS queries and the pings of the gateway get no answer.",
    fault: { kind: "silence", node: "r1" },
    signs: [sign("link.state", "up", false), sign("gateway.reply", "none", false), sign("dns.answer", "timeout")],
  },
  {
    id: "resolver.down",
    truth: "resolver.down",
    summary: "The resolver drops each packet from the client. The routers and the servers operate.",
    fault: { kind: "rule", fault: "blackhole", node: "resolver", peer: "client" },
    signs: [sign("dns.answer", "timeout"), sign("dns.answer", "timeout", false), sign("gateway.reply", "reply", false)],
  },
  {
    id: "resolver.slow",
    truth: "resolver.slow",
    summary: "The resolver delays each answer by 500 ms.",
    fault: { kind: "netem", node: "resolver", link: "to-resolver", spec: "delay 500ms" },
    signs: [sign("dns.time", "long"), sign("http.status", "ok")],
  },
  {
    id: "resolver.failing",
    truth: "resolver.failing",
    summary: "The resolver of the client answers SERVFAIL for each name.",
    fault: null,
    resolver: "failing",
    signs: [sign("dns.answer", "servfail"), sign("dns.answer", "servfail", false)],
  },
  {
    id: "name.missing",
    truth: "name.missing",
    summary: "The zone has no entry for the name.",
    fault: null,
    name: SITE_NAMES.missing,
    signs: [sign("dns.answer", "nxdomain"), sign("dns.answer", "ok", false)],
  },
  {
    id: "zone.unreachable",
    truth: "zone.unreachable",
    summary: "The resolver answers SERVFAIL for the name only, as it does when it reaches no server of the zone.",
    fault: null,
    name: SITE_NAMES.broken,
    signs: [sign("dns.answer", "servfail"), sign("dns.answer", "ok", false)],
  },
  {
    id: "port.closed",
    truth: "port.closed",
    summary: "The name has the address of a host with no program on the HTTPS port.",
    fault: null,
    name: SITE_NAMES.closed,
    signs: [sign("tcp.connect", "refused"), REFERENCE_OK],
  },
  {
    id: "tls.cert-invalid",
    truth: "tls.cert-invalid",
    summary: "The certificate of the target does not have the name.",
    fault: null,
    name: SITE_NAMES.other,
    signs: [sign("tls.handshake", "cert-error"), REFERENCE_OK],
  },
  {
    id: "server.stall",
    truth: "server.stall",
    summary: "The site takes the connection, and then it sends nothing.",
    fault: null,
    name: SITE_NAMES.stalled,
    signs: [sign("tcp.connect", "connected"), sign("tls.handshake", "timeout"), REFERENCE_OK],
  },
  {
    id: "server.slow",
    truth: "server.slow",
    summary: "The site replies after a long time.",
    fault: null,
    name: SITE_NAMES.slow,
    signs: [sign("http.ttfb", "high"), REFERENCE_OK],
  },
  {
    id: "server.error",
    truth: "server.error",
    summary: "The site replies with the status 503.",
    fault: null,
    name: SITE_NAMES.error,
    signs: [sign("http.status", "server-error"), REFERENCE_OK],
  },
  {
    id: "server.limit",
    truth: "server.limit",
    summary: "The site replies with the status 429.",
    fault: null,
    name: SITE_NAMES.limit,
    signs: [sign("http.answer", "limit"), REFERENCE_OK],
  },
  {
    id: "http.redirect-loop",
    truth: "http.redirect-loop",
    summary: "The site redirects each request to the URL of that request.",
    fault: null,
    name: SITE_NAMES.loop,
    signs: [sign("http.answer", "loop"), sign("http.answer", "other", false)],
  },
];

/** This function gives the end of a link of the network on a node. It throws for a link that is not on the node. */
function endOf(node: string, linkName: string): NetworkEnd {
  const link = LAB_NETWORK.links.find((each) => each.name === linkName);
  const end = link === undefined ? undefined : endAt(link, node);
  if (end === undefined) throw new RangeError(`The node ${node} has no end of the link ${linkName}.`);
  return end;
}

/** This function gives the address of a host of the network. */
export function addressOfHost(name: string): string {
  const address = hostAddresses(LAB_NETWORK)[name];
  if (address === undefined) throw new RangeError(`The network has no host ${name}.`);
  return address;
}

/** The address of the default gateway of the client: the first router, on the link of the client. */
export const GATEWAY_ADDRESS: string = addressOf(endOf("r1", "access"));

/** One change in the namespace of a node, and the command that removes it. */
export interface NetworkStep {
  readonly node: string;
  readonly on: readonly string[];
  readonly off: readonly string[];
}

const INJECT = "/opt/harness/inject";

/** The devices that merge or divide segments on the path of the servers. With these functions on, a length is not the length of a packet. */
const MTU_PATH: readonly (readonly [node: string, link: string])[] = [
  ["target", "to-target"],
  ["reference", "to-reference"],
  ["r3", "to-target"],
  ["r3", "to-reference"],
  ["r3", "transit"],
  ["r2", "transit"],
];

/** This function gives the changes that make a fault, in their sequence. The lab removes them in the opposite sequence. */
export function faultSteps(fault: NetworkCaseFault | null): readonly NetworkStep[] {
  if (fault === null) return [];
  // `faultArgs` reads the place only for a silence, and the steps give the node themselves
  const rule = (kind: NetworkFault, peer: string, via: readonly string[], options?: FaultOptions): Pick<NetworkStep, "on" | "off"> => ({
    on: faultArgs(kind, "target", peer, via, options),
    off: faultArgs(kind, "target", peer, via, options, true),
  });
  switch (fault.kind) {
    case "rule": {
      const via = fault.link === undefined ? [] : ["--via", endOf(fault.node, fault.link).device];
      return [{ node: fault.node, ...rule(fault.fault, addressOfHost(fault.peer), via, fault.options) }];
    }
    case "silence":
      return [{ node: fault.node, on: faultArgs("silence", { hop: fault.node, toward: "target" }, "", []), off: faultArgs("silence", { hop: fault.node, toward: "target" }, "", [], {}, true) }];
    case "netem": {
      const { device } = endOf(fault.node, fault.link);
      return [{ node: fault.node, on: [INJECT, "netem", device, ...fault.spec.split(" ")], off: [INJECT, "clear-netem", device] }];
    }
    case "mtu": {
      const offload = MTU_PATH.map(([node, link]): NetworkStep => {
        const { device } = endOf(node, link);
        return { node, on: [INJECT, "offload", device, "off"], off: [INJECT, "offload", device, "on"] };
      });
      const servers = [addressOfHost("target"), addressOfHost("reference")];
      const drop = rule("mtu", servers.join(","), ["--via", endOf(fault.node, fault.link).device], { above: fault.above, protocol: "all" });
      return [...offload, { node: fault.node, ...drop }];
    }
  }
}

/** This function gives the zone of the resolver. A name that is not in the zone gets `NXDOMAIN`. */
export function networkZone(): KernelZone {
  const at = (host: string): KernelZone[string] => ({ rcode: 0, a: [addressOfHost(host)] });
  return {
    [KERNEL_TARGET_NAME]: at("target"),
    [KERNEL_REFERENCE_NAME]: at("reference"),
    [SITE_NAMES.broken]: { rcode: 2 },
    [SITE_NAMES.closed]: at(FAILING_HOST),
    [SITE_NAMES.other]: at("target"),
    ...Object.fromEntries(Object.keys(TARGET_SITES).map((name) => [name, at("target")])),
  };
}

/** This function gives the zone of the second resolver: `SERVFAIL` for each name that the agent asks. */
export function failingZone(): KernelZone {
  return { [KERNEL_TARGET_NAME]: { rcode: 2 }, [KERNEL_REFERENCE_NAME]: { rcode: 2 } };
}

/** This function gives the plan of the agent for a case. It is the plan of the kernel lab, with the name and the resolver of the case. */
export function networkPlan(labCase: Pick<NetworkCase, "name" | "resolver">): AgentPlan {
  const plan = kernelPlan({ target: addressOfHost("target"), reference: addressOfHost("reference"), resolver: addressOfHost("resolver"), gateway: GATEWAY_ADDRESS });
  const failing = addressOfHost(FAILING_HOST);
  return {
    ...plan,
    target: labCase.name ?? plan.target,
    resolver: labCase.resolver === "failing" ? failing : plan.resolver,
    grants: [...plan.grants, `${failing}/32`],
  };
}

/** The commands of the hosts of the network, by the name of the host. */
export type HostCommands = Readonly<Record<string, readonly string[]>>;

/** This function gives the network with the image and the command of each host. A router keeps the image of the harness. */
export function networkWith(image: string, commands: HostCommands): Network {
  const nodes = LAB_NETWORK.nodes.map((node): NetworkNode => {
    if (node.kind === "router") return node;
    const command = commands[node.name];
    if (command === undefined) throw new RangeError(`The host ${node.name} has no command.`);
    return { ...node, image, command };
  });
  return { ...LAB_NETWORK, nodes };
}

/** The TCP port and the UDP port that each host must listen on before the first case. */
export const LISTENERS: readonly { readonly host: string; readonly protocol: "tcp" | "udp"; readonly port: number }[] = [
  { host: "target", protocol: "tcp", port: KERNEL_PORT },
  { host: "reference", protocol: "tcp", port: KERNEL_PORT },
  { host: "resolver", protocol: "udp", port: 53 },
  { host: FAILING_HOST, protocol: "udp", port: 53 },
];
