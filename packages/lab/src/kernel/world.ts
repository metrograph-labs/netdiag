import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { imageOf, openLab, type BuildImage, type ClientImage, type Lab, type LabOptions, type Sibling, type Target, type Topology } from "@mark1russell7/harness";
import { quantity } from "@mark1russell7/quantity";
import { errorMessage } from "@mark1russell7/text";
import type { Authority, Pems, Validity } from "@netdiag/fixtures";
import { DNS_TIMEOUT_MS, HTTP_TIMEOUT_MS, type LabRound, type Visit } from "../run.ts";
import { RESOLVER_SIBLING } from "./hosts.ts";
import { KERNEL_HOP, KERNEL_PORT, KERNEL_REFERENCE_NAME, KERNEL_TARGET_NAME, applySteps, faultPlan, kernelZone, type KernelCase, type KernelPeers } from "./cases.ts";
import { HTTPS_READY, httpsArgs } from "./https.ts";
import { agentArgs, visitOf, type AgentPlan } from "./protocol.ts";
import { RESOLVER_READY, zoneArg } from "./resolver.ts";
import { WHERE_CYCLES } from "./where.ts";

// The world of the kernel lab: the harness of systems with real kernels. The client container is the netdiag image
// and starts the agent. The router `gw` joins the network of the client to the network of the target. The target, the
// reference host and the resolver are on the network of the target. Each round has one world. Each case adds its
// fault to the world, starts the agent, and removes the fault.

/** The base image of the target and of the netdiag image: Node 26 on Debian 13, pinned by digest. */
export const NODE_IMAGE = "node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818";
/** The topology of the kernel lab: one router between the client and the target. */
export const KERNEL_TOPOLOGY: Topology = { name: "kernel", hops: [{ name: KERNEL_HOP, kind: "router", form: "none", idle: quantity(300, "s") }] };
/** The number of echo requests to each address. `path.loss` needs 20 or more. */
export const KERNEL_PING_COUNT = 50;
/** The path of the PEM file of the lab root in the client container. */
export const KERNEL_ROOT_PATH = "/tmp/netdiag-lab-root.pem";
/**
 * The longest time of the agent of one case, in milliseconds. Two pings of 50 requests take approximately 25 seconds. An
 * MTU search of one address behind a black hole takes approximately 20 seconds: each lost size waits 3 seconds.
 */
export const AGENT_LIMIT_MS = 180_000;

/** The path of the root of the repository. The build context of the netdiag image is this folder. */
export const REPOSITORY_ROOT: string = fileURLToPath(new URL("../../../../", import.meta.url));

/** The files of the build context of the netdiag image, from the root of the repository. */
export const IMAGE_FILES: readonly string[] = [
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "packages/fixtures/package.json",
  "packages/lab/package.json",
  "packages/netdiag/package.json",
  "packages/site/package.json",
  "packages/fixtures/src",
  "packages/lab/src",
  "packages/netdiag/src",
  "packages/lab/kernel/Dockerfile",
];

/** The netdiag image: Node, the tools of the visit and the packages of the lab. The harness builds it. */
export function labImage(root: string = REPOSITORY_ROOT): BuildImage {
  return { kind: "build", name: "netdiag-lab", context: root, dockerfile: "packages/lab/kernel/Dockerfile", files: IMAGE_FILES };
}

/** The keys and the certificates of a kernel world. */
export interface KernelTrust {
  /** The lab root, as PEM text. The agent counts it as a public root. */
  readonly root: string;
  readonly target: Pems;
  readonly reference: Pems;
}

/** This function issues the certificates of the kernel world from a root of trust. The default life is the default of `issue`: one day. */
export async function kernelTrust(ca: Authority, validity?: Validity): Promise<KernelTrust> {
  return { root: ca.cert, target: await ca.issue([KERNEL_TARGET_NAME], validity), reference: await ca.issue([KERNEL_REFERENCE_NAME], validity) };
}

/** The addresses of a kernel world. */
export interface KernelAddresses extends KernelPeers {
  readonly resolver: string;
  /** The address of the router `gw` on the network of the client: the default gateway of the client. */
  readonly gateway: string;
}

/** This function gives the plan of the agent in a world. The scope has the addresses of the three lab hosts and of the gateway only. */
export function kernelPlan(addresses: KernelAddresses): AgentPlan {
  return {
    target: KERNEL_TARGET_NAME,
    port: KERNEL_PORT,
    references: [KERNEL_REFERENCE_NAME],
    resolver: addresses.resolver,
    resolverPort: 53,
    gateway: addresses.gateway,
    grants: [
      ...[addresses.target, addresses.reference, addresses.resolver, addresses.gateway].map((address) => `${address}/32`),
      ...(addresses.ipv6 === undefined ? [] : [addresses.ipv6.target, addresses.ipv6.reference].map((address) => `${address}/128`)),
    ],
    pingCount: KERNEL_PING_COUNT,
    mtrCycles: 0,
    owners: false,
    wifi: false,
    root: KERNEL_ROOT_PATH,
    dnsTimeoutMs: DNS_TIMEOUT_MS,
    httpTimeoutMs: HTTP_TIMEOUT_MS,
  };
}

/**
 * This function gives the plan of the agent for a where case. The target is its address, so a lost DNS answer does not
 * stop the visit. The plan has no reference host and no ping. It has `WHERE_CYCLES` cycles of `mtr`.
 *
 * The plan looks up the owner and the origin AS of each hop, as `netdiag check --owners` does. Each hop of the lab
 * has a private address, so each lookup gives the outcome `special`.
 */
export function wherePlan(addresses: KernelAddresses): AgentPlan {
  return { ...kernelPlan(addresses), target: addresses.target, references: [], pingCount: 0, mtrCycles: WHERE_CYCLES, owners: true };
}

/** The HTTPS host of the target on the stock Node image, with its script as a file. It listens on `address`, or on each IPv4 address. */
export function kernelTarget(script: string, pems: Pems, address?: string): Target {
  return {
    image: NODE_IMAGE,
    port: KERNEL_PORT,
    ready: HTTPS_READY,
    files: { "/srv/https.ts": script },
    command: ["node", "/srv/https.ts", ...httpsArgs({ port: KERNEL_PORT, ...pems, address })],
  };
}

/** A started kernel world: the lab of the harness, the reference host, the resolver and their addresses. */
export interface KernelWorld {
  readonly lab: Lab;
  readonly reference: Sibling;
  readonly resolver: Sibling;
  readonly addresses: KernelAddresses;
}

/**
 * This function starts a kernel world on a topology. On a failure, it stops each part that started. In a topology with
 * IPv6, the two servers listen on IPv6 also, and the zone has their IPv6 addresses.
 */
export async function openKernelWorld(trust: KernelTrust, image: BuildImage = labImage(), topology: Topology = KERNEL_TOPOLOGY, options: LabOptions = {}): Promise<KernelWorld> {
  const tag = await imageOf(image);
  const script = readFileSync(new URL("./https.ts", import.meta.url), "utf8");
  const client: ClientImage = { image, command: ["node", "packages/lab/src/kernel/agent.ts"] };
  const listen = topology.host?.ipv6 === true ? "::" : undefined;
  const lab = await openLab(kernelTarget(script, trust.target, listen), client, topology, [], options);
  try {
    const reference = await lab.sibling(tag, ["node", "packages/lab/src/kernel/https.ts", ...httpsArgs({ port: KERNEL_PORT, ...trust.reference, address: listen })], HTTPS_READY);
    const peers: KernelPeers = { target: lab.targetIp, reference: reference.ip, ipv6: ipv6Of(lab, reference, listen !== undefined) };
    const resolver = await lab.sibling(tag, ["node", "packages/lab/src/kernel/resolver.ts", zoneArg(kernelZone(peers))], RESOLVER_READY, { name: RESOLVER_SIBLING });
    const gateway = lab.topology?.hops[KERNEL_HOP]?.address?.client;
    if (gateway === undefined) throw new Error(`The harness gave no address of the router ${KERNEL_HOP} on the network of the client.`);
    return { lab, reference, resolver, addresses: { ...peers, resolver: resolver.ip, gateway } };
  } catch (thrown) {
    await lab.close();
    throw thrown;
  }
}

/** This function gives the IPv6 addresses of the two servers. It throws when a world with IPv6 has none. */
function ipv6Of(lab: Lab, reference: Sibling, wanted: boolean): KernelPeers["ipv6"] {
  if (!wanted) return undefined;
  if (lab.ipv6 === undefined || reference.ipv6 === undefined) throw new Error("The harness gave no IPv6 address of the servers.");
  return { target: lab.ipv6.target, reference: reference.ipv6 };
}

/**
 * This function starts the agent with a plan in a world, and waits for its last line. It gives each line of the agent. A
 * wait that ends with no last line gives its reason in `ended`, not a throw. `files` go into the container of the agent.
 */
export async function agentLines(world: KernelWorld, plan: AgentPlan, trust: KernelTrust, files: readonly { readonly content: string; readonly target: string }[] = []): Promise<{ readonly events: readonly { readonly ev: string }[]; readonly ended?: string | undefined }> {
  const probe = await world.lab.probe(agentArgs(plan), [{ content: trust.root, target: KERNEL_ROOT_PATH }, ...files]);
  let ended: string | undefined;
  try {
    await probe.until(["done", "fail"], AGENT_LIMIT_MS);
  } catch (thrown) {
    ended = errorMessage(thrown);
  } finally {
    await probe.stop();
  }
  return { events: probe.events, ended };
}

/** The part of a case that a kernel world uses: its fault, or none. */
export type KernelFaulted = Pick<KernelCase, "fault">;

/**
 * This function adds the fault of a case to a world, starts the agent with the plan of `agent` and waits for its last
 * line. Then it removes the fault. A wait that ends with no last line gives a problem, not a throw.
 */
export async function visitKernel(
  world: KernelWorld,
  labCase: KernelFaulted,
  trust: KernelTrust,
  agent: (addresses: KernelAddresses) => AgentPlan = kernelPlan,
): Promise<Visit> {
  const plan = faultPlan(labCase.fault, world.addresses);
  try {
    await applySteps(world.lab, plan.apply);
    const { events, ended } = await agentLines(world, agent(world.addresses), trust);
    return visitOf(events, ended, world.addresses.gateway);
  } finally {
    await applySteps(world.lab, plan.lift);
  }
}

/**
 * This function starts the world of a round. Each case of the round uses it, and the round closes it. `agent` gives
 * the plan of the agent in the world.
 */
export async function startKernelRound<C extends KernelFaulted = KernelCase>(
  trust: KernelTrust,
  image: BuildImage = labImage(),
  agent: (addresses: KernelAddresses) => AgentPlan = kernelPlan,
): Promise<LabRound<C>> {
  const world = await openKernelWorld(trust, image);
  return { visit: (labCase) => visitKernel(world, labCase, trust, agent), close: () => world.lab.close() };
}
