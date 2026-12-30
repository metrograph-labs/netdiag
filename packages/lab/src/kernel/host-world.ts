import { setTimeout as sleep } from "node:timers/promises";
import { HOST_TOPOLOGIES, RADIO_DEVICE, type BuildImage } from "@mark1russell7/harness";
import type { Catalog } from "@mark1russell7/netdiag";
import type { CommandRunner } from "@mark1russell7/netdiag/tools";
import { runCommand } from "@procedures/shell/command";
import { runRounds, type CaseRun, type LabRound } from "../run.ts";
import { hostFault, hostTopology, hostWorlds, type CertificateLife, type HostCase, type HostWorldPlan } from "./hosts.ts";
import { visitOf, type AgentPlan } from "./protocol.ts";
import { agentLines, kernelPlan, labImage, openKernelWorld, type KernelAddresses, type KernelTrust } from "./world.ts";

// The worlds of the host cases. Each world is a topology of the harness with the servers and the resolver of the kernel
// lab. Each round of a topology has one world. Each case applies its fault, starts the agent and lifts the fault.

/** The number of echo requests to each address in a host case. The feature `path.loss` needs 20 or more. */
export const HOST_PING_COUNT = 20;
/** The path of the file with the networks of the supplicant in the client container. */
export const NETWORKS_PATH = "/tmp/netdiag-networks.txt";
/** How long the lab waits before it changes the radio, in milliseconds. The supplicant ignores a new scan for some seconds after a scan. */
export const RADIO_SETTLE_MS = 8000;
/** The time limit of one command of Docker, in milliseconds. */
const DOCKER_LIMIT_MS = 30_000;
/** The label that the containers of the harness have. */
const LAB_LABEL = "org.testcontainers=true";

/** The visit of a host case, with the lines that its agent wrote. A replay reads them again. */
export interface HostVisit {
  readonly case: string;
  readonly round: number;
  readonly gateway: string;
  readonly events: readonly { readonly ev: string }[];
}

/** The certificates of each life. */
export type HostTrust = Readonly<Record<CertificateLife, KernelTrust>>;

/** This function gives the plan of the agent for a host case. The scope also has the address of the client, for the search of a second host with it. */
export function hostPlan(addresses: KernelAddresses, client: string, radio: boolean): AgentPlan {
  const plan = kernelPlan(addresses);
  return { ...plan, grants: [...plan.grants, `${client}/32`], pingCount: HOST_PING_COUNT, wifi: radio, ...(radio ? { networks: NETWORKS_PATH } : {}) };
}

/**
 * This function gives the output of `wpa_cli list_networks` of the client. The supplicant of the harness operates in a
 * container of its own, and `Lab` gives no access to it. Thus the function asks each container of the lab, and takes the
 * one that has the supplicant. The other containers have no `wpa_cli` or no supplicant, and their commands fail.
 */
export async function supplicantNetworks(run: CommandRunner = runCommand): Promise<string> {
  const docker = (...args: readonly string[]) => run("docker", { args, timeout: DOCKER_LIMIT_MS, signal: AbortSignal.timeout(DOCKER_LIMIT_MS) });
  const listed = await docker("ps", "--quiet", "--filter", `label=${LAB_LABEL}`);
  if (listed.exitCode !== 0) throw new Error(`Docker gave no list of the containers: ${listed.stderr.trim()}`);
  for (const id of listed.stdout.split("\n").filter((line) => line !== "")) {
    const asked = await docker("exec", id, "wpa_cli", "-i", RADIO_DEVICE, "list_networks");
    if (asked.exitCode === 0 && asked.stdout.startsWith("network id")) return asked.stdout;
  }
  throw new Error("No container of the lab has the supplicant of the client.");
}

/** This function starts the world of the host cases of one plan in one round. `keep` gets the lines of each agent. */
export async function startHostRound(plan: HostWorldPlan, round: number, trusts: HostTrust, keep: (visit: HostVisit) => void, image: BuildImage = labImage()): Promise<LabRound<HostCase>> {
  const topology = HOST_TOPOLOGIES[plan.topology];
  const trust = trusts[plan.life];
  const radio = topology.host?.radio !== undefined;
  const world = await openKernelWorld(trust, image, hostTopology(topology), { prober: false });
  const { lab, addresses } = world;
  return {
    async visit(labCase) {
      const fault = hostFault(labCase, topology, round);
      if (radio) await sleep(RADIO_SETTLE_MS);
      try {
        if (fault !== null) await lab.applyFault(fault);
        const files = radio ? [{ content: await supplicantNetworks(), target: NETWORKS_PATH }] : [];
        const { events, ended } = await agentLines(world, hostPlan(addresses, lab.clientIp, radio), trust, files);
        keep({ case: labCase.id, round, gateway: addresses.gateway, events: [...events] });
        return visitOf(events, ended, addresses.gateway);
      } finally {
        if (fault !== null) await lab.liftFault(fault);
        await lab.forget();
      }
    },
    close: () => lab.close(),
  };
}

/** This function operates the host cases: the rounds of each world, one world after the other. */
export async function runHosts(rounds: number, trusts: HostTrust, catalog: Catalog, onRun: (run: CaseRun) => void, keep: (visit: HostVisit) => void): Promise<CaseRun[]> {
  const runs: CaseRun[] = [];
  for (const { plan, cases } of hostWorlds()) runs.push(...(await runRounds(cases, rounds, (round) => startHostRound(plan, round, trusts, keep), catalog, onRun)));
  return runs;
}
