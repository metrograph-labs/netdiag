import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { imageOf, openNetworkLab, type NetworkLab, type NetworkLabOptions } from "@mark1russell7/harness";
import { createCluster, openKindNetwork, scenario } from "@mark1russell7/kind";
import { errorMessage } from "@mark1russell7/text";
import type { Authority } from "@netdiag/fixtures";
import { KERNEL_PORT, KERNEL_REFERENCE_NAME } from "../kernel/cases.ts";
import { httpsArgs } from "../kernel/https.ts";
import { agentArgs, visitOf } from "../kernel/protocol.ts";
import { zoneArg } from "../kernel/resolver.ts";
import { AGENT_LIMIT_MS, KERNEL_ROOT_PATH, labImage, type KernelTrust } from "../kernel/world.ts";
import type { LabRound, Visit } from "../run.ts";
import { FAILING_HOST, GATEWAY_ADDRESS, LISTENERS, TARGET_CERTIFICATE_NAMES, TARGET_SITES, failingZone, faultSteps, networkPlan, networkWith, networkZone, type HostCommands, type NetworkCase, type NetworkLayer } from "./cases.ts";

// The world of the network lab. The harness opens the network of cases.ts, and each host starts a program of the
// kernel lab from the netdiag image. Each round has one network. Each case makes its fault, starts the agent in the
// client, and removes the fault. The labs need Docker, so only CI starts them.

/** The part of a lab of the harness that the cases use. */
export type CaseLab = Pick<NetworkLab, "run" | "tool">;

/** This function opens a network on a layer. */
export type OpenNetwork = (options: NetworkLabOptions) => Promise<NetworkLab>;

/** The limit for the programs of the hosts to listen, in milliseconds. */
const LISTEN_LIMIT_MS = 60_000;
const POLL_MS = 500;

/** The hosts whose kernels keep TCP metrics of the client from one case to the next. */
const TCP_HOSTS = ["client", "target", "reference"] as const;

/** This function issues the certificates of the network lab from a root of trust. Each certificate has a life of one day. */
export async function networkTrust(ca: Authority): Promise<KernelTrust> {
  return { root: ca.cert, target: await ca.issue([...TARGET_CERTIFICATE_NAMES]), reference: await ca.issue([KERNEL_REFERENCE_NAME]) };
}

/** This function gives the command of each host. No argument has a space, because containerlab divides the command at its spaces. */
export function hostCommandsOf(trust: KernelTrust): HostCommands {
  const https = ["node", "packages/lab/src/kernel/https.ts"];
  const resolver = ["node", "packages/lab/src/kernel/resolver.ts"];
  return {
    client: ["sleep", "infinity"],
    target: [...https, ...httpsArgs({ port: KERNEL_PORT, ...trust.target, sites: TARGET_SITES })],
    reference: [...https, ...httpsArgs({ port: KERNEL_PORT, ...trust.reference })],
    resolver: [...resolver, zoneArg(networkZone())],
    [FAILING_HOST]: [...resolver, zoneArg(failingZone())],
  };
}

/**
 * This function tells if a table of the kernel (`/proc/net/tcp` or `/proc/net/udp`) has a socket that waits on a port. A TCP
 * socket that listens has the state `0A`. A UDP socket with no peer has the state `07`.
 */
export function listensOn(table: string, protocol: "tcp" | "udp", port: number): boolean {
  const local = `:${port.toString(16).toUpperCase().padStart(4, "0")}`;
  return table.split("\n").some((line) => {
    const [, address, , state] = line.trim().split(/\s+/);
    return address?.endsWith(local) === true && state === (protocol === "tcp" ? "0A" : "07");
  });
}

/** This function waits until the program of each host listens. It throws after one minute. */
async function waitForPrograms(lab: CaseLab): Promise<void> {
  const start = performance.now();
  for (const { host, protocol, port } of LISTENERS) {
    while (!listensOn(await lab.tool(host, ["cat", `/proc/net/${protocol}`]), protocol, port)) {
      if (performance.now() - start > LISTEN_LIMIT_MS) throw new Error(`The program of ${host} does not listen on the ${protocol} port ${port}.`);
      await sleep(POLL_MS);
    }
  }
}

/** This function writes the lab root into the client. The agent counts it as a public root. */
async function writeRoot(lab: CaseLab, trust: KernelTrust): Promise<void> {
  const program = `require("node:fs").writeFileSync(process.argv[1], Buffer.from(process.argv[2], "base64"))`;
  const wrote = await lab.run("client", ["node", "-e", program, KERNEL_ROOT_PATH, Buffer.from(trust.root, "utf8").toString("base64")]);
  if (wrote.code !== 0) throw new Error(`The client did not write the lab root: ${wrote.stderr}`);
}

/** This function reads the lines of the agent. A line that is not JSON gives a line of an unknown kind, which is a problem of the visit. */
export function agentEvents(stdout: string): { readonly ev: string }[] {
  return stdout
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => {
      try {
        const parsed: unknown = JSON.parse(line);
        if (typeof parsed === "object" && parsed !== null && "ev" in parsed && typeof parsed.ev === "string") return parsed as { readonly ev: string };
      } catch {
        // the line below tells the text
      }
      return { ev: `not a line of the agent: ${line.slice(0, 200)}` };
    });
}

/**
 * This function makes the fault of a case, starts the agent and removes the fault. It removes the changes in the opposite
 * sequence, also after an error. It also removes a change whose command failed, because the command can make a part of it.
 * `onLeft` gets the text of each change that stays, because the next case then has two faults.
 */
export async function visitNetwork(lab: CaseLab, labCase: Pick<NetworkCase, "fault" | "name" | "resolver">, onLeft?: (left: string) => void): Promise<Visit> {
  const undo: (readonly [node: string, argv: readonly string[]])[] = TCP_HOSTS.map((node) => [node, ["ip", "tcp_metrics", "flush", "all"]] as const);
  let visit: Visit;
  try {
    for (const step of faultSteps(labCase.fault)) {
      undo.push([step.node, step.off]);
      await lab.tool(step.node, step.on);
    }
    const output = await lab.run("client", ["node", "packages/lab/src/kernel/agent.ts", ...agentArgs(networkPlan(labCase))], AGENT_LIMIT_MS);
    visit = visitOf(agentEvents(output.stdout), `its exit code is ${output.code}. ${output.stderr.trim()}`, GATEWAY_ADDRESS);
  } catch (thrown) {
    visit = { status: "no-visit", reason: `The case did not end: ${errorMessage(thrown)}` };
  }
  const left: string[] = [];
  for (const [node, argv] of undo.reverse()) {
    try {
      await lab.tool(node, argv);
    } catch (thrown) {
      left.push(`${argv.join(" ")} at ${node}: ${errorMessage(thrown)}`);
    }
  }
  if (left.length === 0) return visit;
  onLeft?.(left.join(" "));
  const first = visit.status === "no-visit" ? `${visit.reason} ` : "";
  return { status: "no-visit", reason: `${first}The lab did not remove each change. ${left.join(" ")}` };
}

/**
 * This function opens the network of a round. Each case of the round uses it, and the round closes it. After a change that
 * stays, each later case of the round gives no visit. `tag` is the tag of the netdiag image.
 */
export async function startNetworkRound(open: OpenNetwork, trust: KernelTrust, tag: string, commit: string): Promise<LabRound<NetworkCase>> {
  const lab = await open({ network: networkWith(tag, hostCommandsOf(trust)), code: { commit, dirty: false } });
  try {
    await waitForPrograms(lab);
    await writeRoot(lab, trust);
  } catch (thrown) {
    await lab.close();
    throw thrown;
  }
  let stays: string | undefined;
  const visit = (labCase: NetworkCase): Promise<Visit> =>
    stays === undefined
      ? visitNetwork(lab, labCase, (left) => (stays = left))
      : Promise.resolve({ status: "no-visit", reason: `A case before this one left a change in the network. ${stays}` });
  return { visit, close: () => lab.close() };
}

/** This function builds the netdiag image and gives its tag. */
export function networkImage(): Promise<string> {
  return imageOf(labImage());
}

/** The openers of the two layers, and the function that gets the text of a clean-up that failed. A test gives its own. */
export interface LayerParts {
  readonly openE3: OpenNetwork;
  /** This function makes the kind cluster of the layer E2. `folder` holds its kubeconfig. */
  readonly startE2: (folder: string) => Promise<{ readonly open: OpenNetwork; readonly stop: () => Promise<unknown> }>;
  readonly warn: (text: string) => void;
}

const LAYER_PARTS: LayerParts = {
  openE3: openNetworkLab,
  startE2: async (folder) => {
    const cluster = await createCluster(scenario("netdiag-network", "iptables", 0), folder);
    return { open: (options) => openKindNetwork(cluster, options), stop: () => cluster.delete() };
  },
  warn: (text) => void process.stderr.write(`${text}\n`),
};

/**
 * This function gives the opener of a layer to some work, and closes what the rounds share after it. The layer E3 opens
 * each network under containerlab. The layer E2 makes one kind cluster of one node, and deletes it after the work. A
 * cluster that it cannot delete gives a warning, and the result of the work stays.
 */
export async function withLayer<T>(layer: NetworkLayer, work: (open: OpenNetwork) => Promise<T>, parts: LayerParts = LAYER_PARTS): Promise<T> {
  if (layer === "E3") return work(parts.openE3);
  // the folder holds the kubeconfig, which is a credential
  const folder = await mkdtemp(join(tmpdir(), "netdiag-network-"));
  try {
    const cluster = await parts.startE2(folder);
    try {
      return await work(cluster.open);
    } finally {
      await cluster.stop().catch((thrown: unknown) => parts.warn(`The lab did not delete its kind cluster: ${errorMessage(thrown)}`));
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
