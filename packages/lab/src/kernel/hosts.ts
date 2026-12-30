import type { HostFault, HostTopologyName, Topology } from "@mark1russell7/harness";
import type { LaterClass } from "../report.ts";
import type { CaseBase } from "../run.ts";

// The host cases of the kernel lab: the faults of the client computer and of its local network. The topologies and the
// faults are the data of the harness (`HOST_TOPOLOGIES`). A case names its topology and picks its faults from it, so this
// module has no copy of them. It imports no value of the harness, so the unit tests start no container.
//
// The harness reads back the outcome of each of these faults, or it throws. Thus a host case has no signs. A probe of
// netdiag that does not see its fault gives a miss of the class, and not a run with no read.
// Each host case names the sign that the probe of its class gives (`own`). The gate `hostSignGate` holds this sign.

/** The name that the faults of the harness use for the resolver. The resolver of the lab takes this name. */
export const RESOLVER_SIBLING = "resolver";

/**
 * How long the certificates of a world are valid: one day, or one year. The false clock is 3 days from the true time.
 * Thus a certificate of one day is out of its dates on that clock, and a certificate of one year is not.
 */
export type CertificateLife = "day" | "year";

/** A world of the host cases: a topology of the harness, and the life of the certificates of its servers. */
export interface HostWorldPlan {
  readonly topology: HostTopologyName;
  readonly life: CertificateLife;
}

/** The sign that one probe of netdiag gives of the fault of a host case. */
export interface HostSign {
  /** The id of the probe. */
  readonly probe: string;
  /** The evidence as `feature=value`, with no role. */
  readonly evidence: string;
}

/** A host case: its world, and the faults that it takes from the topology of its world. */
export interface HostCase extends CaseBase, HostWorldPlan {
  readonly summary: string;
  /** The sign of the fault from the probe of its class. The control has none. The gate `hostSignGate` reads it. */
  readonly own?: HostSign | undefined;
  /** This function picks the faults of the case from the faults of its topology. A case with no function has no fault. */
  readonly picks?: ((fault: HostFault) => boolean) | undefined;
}

const DAY = { life: "day", signs: [] } as const;

/** The host cases: two controls, and one case or more for each host fault. Each case is in each round. */
export const HOST_CASES: readonly HostCase[] = [
  {
    ...DAY,
    id: "host.none",
    truth: "none",
    summary: "The world has two more hosts on the network of the client, and no fault. The search for a second host with the same address finds none.",
    topology: "address",
  },
  {
    ...DAY,
    id: "interface.down",
    own: { probe: "link.state", evidence: "link.state=down" },
    truth: "interface.down",
    summary: "The link of the client is down.",
    topology: "link",
    picks: (fault) => fault.kind === "link-down",
  },
  {
    ...DAY,
    id: "address.conflict",
    own: { probe: "ip.duplicate", evidence: "address.owner=conflict" },
    truth: "address.conflict",
    summary: "A second host takes the address of the client and tells its neighbors.",
    topology: "address",
    variant: { degree: "lost" },
    picks: (fault) => fault.kind === "address-conflict",
  },
  {
    ...DAY,
    id: "resolver.slow",
    own: { probe: "dns.query", evidence: "dns.time=long" },
    truth: "resolver.slow",
    summary: "The resolver delays each answer by 500 ms.",
    topology: "resolver",
    picks: (fault) => fault.kind === "sibling-netem" && fault.sibling === RESOLVER_SIBLING,
  },
  {
    ...DAY,
    id: "resolver.down",
    own: { probe: "dns.query", evidence: "dns.answer=timeout" },
    truth: "resolver.down",
    summary: "The resolver gives no answer. The router and the servers operate.",
    topology: "resolver",
    picks: (fault) => fault.kind === "sibling" && fault.sibling === RESOLVER_SIBLING && fault.fault === "silence",
  },
  {
    ...DAY,
    id: "dhcp.none",
    own: { probe: "ip.address", evidence: "address.state=missing" },
    truth: "dhcp.none",
    summary: "The DHCP server gives no answer, so the client has no address.",
    topology: "lease",
    picks: (fault) => fault.kind === "lease" && fault.form === "silent",
  },
  {
    ...DAY,
    id: "ipv6.no-route",
    own: { probe: "http.request", evidence: "ip.family=ipv4-only" },
    truth: "ipv6.broken",
    summary: "The client has an IPv6 address and no IPv6 route to the servers. IPv4 works.",
    topology: "ipv6",
    picks: (fault) => fault.kind === "ipv6" && fault.form === "no-route",
  },
  {
    ...DAY,
    id: "ipv6.false-router",
    own: { probe: "http.request", evidence: "ip.family=ipv4-only" },
    truth: "ipv6.broken",
    summary: "A false router tells the client that it is the IPv6 router, and it drops each packet. IPv4 works.",
    topology: "ipv6",
    picks: (fault) => fault.kind === "ipv6" && fault.form === "false-router",
  },
  {
    id: "clock.in-dates",
    own: { probe: "http.request", evidence: "clock.time=wrong" },
    truth: "clock.wrong",
    summary: "The clock of the client is 3 days ahead or behind. Each certificate is in its dates on that clock.",
    topology: "clock",
    life: "year",
    signs: [],
    variant: { degree: "in-dates" },
    picks: (fault) => fault.kind === "clock",
  },
  {
    ...DAY,
    id: "clock.out-of-dates",
    own: { probe: "http.request", evidence: "tls.handshake=cert-error" },
    truth: "clock.wrong",
    summary: "The clock of the client is 3 days ahead or behind. Each certificate is out of its dates on that clock.",
    topology: "clock",
    variant: { degree: "out-of-dates" },
    picks: (fault) => fault.kind === "clock",
  },
  {
    ...DAY,
    id: "radio.none",
    truth: "none",
    summary: "The client has a Wi-Fi link with a strong signal, a free channel and no refused network. There is no fault.",
    topology: "radio",
  },
  {
    ...DAY,
    id: "wifi.weak",
    own: { probe: "wifi.link", evidence: "wifi.signal=weak" },
    truth: "wifi.weak",
    summary: "The signal of the access point is -85 dBm. The false air loses no frame.",
    topology: "radio",
    variant: { degree: "steady" },
    picks: (fault) => fault.kind === "radio" && fault.fault.form === "weak",
  },
  {
    ...DAY,
    id: "wifi.busy",
    own: { probe: "wifi.link", evidence: "wifi.channel=busy" },
    truth: "wifi.busy",
    summary: "The access point tells that its channel is in use for 90 % of the time. The false air loses no frame.",
    topology: "radio",
    variant: { degree: "steady" },
    picks: (fault) => fault.kind === "radio" && fault.fault.form === "busy",
  },
  {
    ...DAY,
    id: "wifi.refused",
    own: { probe: "wifi.link", evidence: "wifi.join=refused" },
    truth: "wifi.refused",
    summary: "The access point has a different passphrase and refuses the client. The other link of the client operates.",
    topology: "radio",
    variant: { degree: "other-link" },
    picks: (fault) => fault.kind === "radio" && fault.fault.form === "refused",
  },
];

/** The host classes whose correct actions have no bar. The gate shows them, and it holds only their harm. */
export const HOST_OPEN_ACTIONS: readonly LaterClass[] = [
  {
    hypothesis: "address.conflict",
    reason: "The two hosts take the answers in turn. The action is `wait-network` when the client loses them, and `retry` when it gets them. The lab does not control which host gets them.",
  },
];

/** This function gives the host cases of each world, in the order of the cases. The cases of one world use one topology and one life. */
export function hostWorlds(cases: readonly HostCase[] = HOST_CASES): readonly { readonly plan: HostWorldPlan; readonly cases: readonly HostCase[] }[] {
  const worlds = new Map<string, { plan: HostWorldPlan; cases: HostCase[] }>();
  for (const labCase of cases) {
    const key = `${labCase.topology} ${labCase.life}`;
    const world = worlds.get(key);
    if (world === undefined) worlds.set(key, { plan: { topology: labCase.topology, life: labCase.life }, cases: [labCase] });
    else world.cases.push(labCase);
  }
  return [...worlds.values()];
}

/**
 * This function gives the fault of a case in a round, or `null` for a case with no fault. A case that picks two faults
 * takes them in turn. It throws when the topology has no fault of the case, for example after a change of the harness.
 */
export function hostFault(labCase: HostCase, topology: Topology, round: number): HostFault | null {
  if (labCase.picks === undefined) return null;
  const faults = (topology.faults ?? []).map((timed) => timed.fault).filter(labCase.picks);
  const fault = faults[round % faults.length];
  if (fault === undefined) throw new Error(`The topology ${topology.name} of the harness has no fault for the case ${labCase.id}.`);
  return fault;
}

/**
 * This function gives a topology of the harness for a world of the lab. It has no timed faults, because the lab applies
 * each fault itself. It has no resolver, because the resolver of the lab takes its name and answers from the zone of the lab.
 */
export function hostTopology(topology: Topology): Topology {
  const { faults: _faults, host, ...path } = topology;
  if (host === undefined) return path;
  const { siblings, ...parts } = host;
  const others = (siblings ?? []).filter((sibling) => sibling.name !== RESOLVER_SIBLING);
  return { ...path, host: { ...parts, ...(others.length === 0 ? {} : { siblings: others }) } };
}
