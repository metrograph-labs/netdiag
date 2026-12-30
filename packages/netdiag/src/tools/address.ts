import { addressClass, addressFamily, canonicalAddress, cidrContains, parseCidr } from "../address/index.ts";
import { isRecord, observe, type Observation } from "../fact.ts";
import { IP_ADDRESS, IP_DUPLICATE, type AddressedInterface, type AddressState, type IpAddresses, type IpDuplicate } from "../kinds.ts";
import { LINK_SUBJECT } from "../probes/link.ts";
import { defineProbe, type Availability, type Probe, type ProbeContext } from "../probe.ts";
import { target } from "../target.ts";
import { ENGLISH, firstLine, toolAddress } from "./common.ts";
import { AVAILABILITY_TIMEOUT_MS, availabilityOf, runTool, TOOL_MARGIN_MS, type ToolCommand, type ToolHost, type ToolRaw } from "./host.ts";

// The adapters of two Linux tools for the addresses of this computer.
//
// - `ip -j -d addr show` of iproute2 gives each interface as JSON, also an interface with a link and no address. The
//   function `os.networkInterfaces()` does not list such an interface, so it cannot show a lease that is not there.
// - `arping -D` of iputils asks the local network who has the address of this computer. Its sender address is 0.0.0.0, so
//   this computer does not answer, and no host changes its ARP table (RFC 5227).

/** The input of the address probe. */
export interface AddressInput {
  /** The IP address of the default gateway. The state is `assigned` when an interface with a link has it in its network. */
  readonly gateway?: string | undefined;
}

/** The time limit of `ip addr show`, in milliseconds. */
export const ADDRESS_TIMEOUT_MS = 5000;

const IP_ADDR: ToolCommand = { command: "ip", args: ["-j", "-d", "addr", "show"], timeoutMs: ADDRESS_TIMEOUT_MS + TOOL_MARGIN_MS, env: ENGLISH };

/** This function throws when a command did not start, when the time limit stopped it, or when it failed. */
function outputOf(raw: ToolRaw): string {
  const what = [raw.command, ...raw.args].join(" ");
  if (raw.error !== undefined) throw new Error(`The command ${what} did not start: ${raw.error}`);
  if (raw.timedOut === true) throw new Error(`The time limit stopped the command ${what}.`);
  if (raw.exitCode !== 0) throw new Error(`The command ${what} failed: ${firstLine(raw.stderr) ?? `exit code ${raw.exitCode}`}`);
  return raw.stdout;
}

/** The kinds of an interface that the kernel makes for a tunnel or for the programs of this computer. */
const INSIDE_KINDS: readonly string[] = ["dummy", "gre", "ifb", "ipip", "sit", "tun", "vxlan", "wireguard"];

/** This function gives the kind of a virtual interface, for example `bridge`. A network card has no kind. */
function kindOf(entry: Readonly<Record<string, unknown>>): string | undefined {
  const info = entry["linkinfo"];
  return isRecord(info) && typeof info["info_kind"] === "string" ? info["info_kind"] : undefined;
}

/**
 * This function tells if an interface goes to no network outside. A bridge goes outside only through a port that is a
 * network card. A `veth` with no bridge goes outside, because it is the interface of a computer that is a container.
 */
function staysInside(entry: Readonly<Record<string, unknown>>, entries: readonly unknown[]): boolean {
  const kind = kindOf(entry);
  if (kind === "veth") return entry["master"] !== undefined;
  if (kind !== "bridge") return kind !== undefined && INSIDE_KINDS.includes(kind);
  return !entries.some((port) => isRecord(port) && port["master"] === entry["ifname"] && !["tun", "veth"].includes(kindOf(port) ?? ""));
}

/** This function reads one interface of the JSON of `ip`. It gives no interface for loopback */
function interfaceOfIp(entry: unknown, _at: number, entries: readonly unknown[]): AddressedInterface[] {
  if (!isRecord(entry) || typeof entry["ifname"] !== "string") return [];
  const flags: readonly unknown[] = Array.isArray(entry["flags"]) ? entry["flags"] : [];
  if (flags.includes("LOOPBACK") || entry["link_type"] === "loopback") return [];
  const infos: readonly unknown[] = Array.isArray(entry["addr_info"]) ? entry["addr_info"] : [];
  const addresses = infos.flatMap((info) => {
    if (!isRecord(info) || typeof info["local"] !== "string" || typeof info["prefixlen"] !== "number") return [];
    return addressClass(info["local"]) === "link-local" ? [] : [`${canonicalAddress(info["local"])}/${info["prefixlen"]}`];
  });
  // UP tells that the interface is on. LOWER_UP tells that the driver has a carrier.
  return [{ name: entry["ifname"], link: flags.includes("UP") && flags.includes("LOWER_UP"), addresses, ...(staysInside(entry, entries) ? { inside: true } : {}) }];
}

function holds(cidrs: readonly string[], address: string): string | undefined {
  return cidrs.find((text) => {
    const range = parseCidr(text);
    return range.tag === "ok" && cidrContains(range.value, address);
  });
}

/**
 * This function gives the state of the addresses of the interfaces. The links come first: an interface with no link can keep
 * its address. A gateway needs an address of its own family. A router gives an IPv6 address with no DHCP server, so
 * an interface can have an IPv6 address and no lease. An interface with `inside` counts only when its network has the gateway.
 */
function addressState(interfaces: readonly AddressedInterface[], gateway: string | undefined): AddressState {
  const joins = (entry: AddressedInterface): boolean => gateway !== undefined && holds(entry.addresses, gateway) !== undefined;
  const linked = interfaces.filter((entry) => entry.link && (entry.inside !== true || joins(entry)));
  if (linked.length === 0) return "no-link";
  const family = gateway === undefined ? undefined : addressFamily(gateway);
  const addressed = (entry: AddressedInterface): boolean => entry.addresses.some((cidr) => family === undefined || addressFamily(cidr.slice(0, cidr.indexOf("/"))) === family);
  const has = linked.some((entry) => (gateway === undefined ? addressed(entry) : joins(entry)));
  return has || linked.every(addressed) ? "assigned" : "missing";
}

/**
 * This function reads the raw output of `ip -j -d addr show` into the value of a fact `ip.address`. It throws for output that
 * it cannot read.
 */
export function readAddresses(raw: ToolRaw, input: AddressInput = {}): IpAddresses {
  const text = outputOf(raw);
  let entries: unknown;
  try {
    entries = JSON.parse(text);
  } catch {
    entries = undefined;
  }
  if (!Array.isArray(entries)) throw new Error(`netdiag cannot read the JSON of ip addr show: ${firstLine(text) ?? "no output"}`);
  const interfaces = entries.flatMap(interfaceOfIp);
  return { state: addressState(interfaces, input.gateway), interfaces, ...(input.gateway === undefined ? {} : { gateway: input.gateway }) };
}

/** This function gives the availability of a tool of Linux. The pattern `version` names the project of the tool. */
async function linuxTool(host: ToolHost, tool: string, version: RegExp, project: string, context: ProbeContext): Promise<Availability> {
  if (host.platform !== "linux") return { available: false, reason: `netdiag starts ${tool} only on Linux, not on ${host.platform}.` };
  const output = await host.run(tool, ["-V"], { timeoutMs: AVAILABILITY_TIMEOUT_MS, signal: context.signal, env: ENGLISH });
  if (output.error === undefined && !version.test(`${output.stdout}\n${output.stderr}`)) {
    return { available: false, reason: `netdiag reads only the ${tool} of ${project}. This ${tool} does not tell its version.` };
  }
  return availabilityOf(tool, output, version);
}

/**
 * This function makes the probe `ip.address`: the addresses of the interfaces of this computer, from the tool `ip` of
 * iproute2. The probe sends no packet, so it needs no grant. It is available only on Linux.
 *
 * An interface with a link and no address is the sign of a computer that got no lease from a DHCP server.
 */
export function addressProbe(host: ToolHost): Probe<AddressInput, ToolRaw> {
  return defineProbe<AddressInput, ToolRaw>({
    id: "ip.address",
    version: "1",
    summary: "The interfaces of this computer with their links and their addresses.",
    layer: "ip",
    mode: "passive",
    kinds: [IP_ADDRESS],
    tool: "ip",
    peers: () => [],
    available: (context) => linuxTool(host, "ip", /iproute2-(\S+)/, "iproute2", context),
    run: (_input, context) => runTool(host, IP_ADDR, context),
    parse: (raw, input): readonly Observation[] => [observe(IP_ADDRESS, target(input.gateway ?? LINK_SUBJECT), readAddresses(raw, input), { start: raw.start, end: raw.end })],
  });
}

/** The input of the duplicate probe: an IPv4 address of this computer and its interface. */
export interface DuplicateInput {
  /** The IPv4 address of this computer. */
  readonly address: string;
  /** The interface that has the address, for example `eth0`. */
  readonly interface: string;
}

/** The time that the search waits for an answer, in seconds. `arping` sends two requests in it. */
export const ARPING_WAIT_S = 3;

/** This function gives the command of `arping` for an input. It throws for an address that is not IPv4 and for a name that is not an interface. */
export function arpingCommand(input: DuplicateInput): ToolCommand {
  const { address, family } = toolAddress(input.address);
  if (family !== "ipv4") throw new TypeError(`"${input.address}" is not an IPv4 address. ARP has no IPv6 addresses.`);
  // The kernel accepts a name of at most 15 characters with no space and no "/". A "-" at the start is an option for arping.
  if (!/^[^\s/-][^\s/]{0,14}$/.test(input.interface)) throw new TypeError(`"${input.interface}" is not the name of an interface.`);
  return { command: "arping", args: ["-D", "-c", "2", "-w", String(ARPING_WAIT_S), "-I", input.interface, address], timeoutMs: ARPING_WAIT_S * 1000 + TOOL_MARGIN_MS, env: ENGLISH };
}

/**
 * This function reads the raw output of `arping -D` into the value of a fact `ip.duplicate`. A line of an answer has the MAC
 * address of the other host in brackets. Output with no count of the answers gives the outcome `error`.
 */
export function readArping(raw: ToolRaw, input: DuplicateInput): IpDuplicate {
  const base = { address: input.address, interface: input.interface };
  if (raw.error !== undefined) return { ...base, outcome: "error", detail: raw.error };
  const mac = /^\w+ reply from \S+ \[([0-9a-f]{2}(?::[0-9a-f]{2}){5})\]/im.exec(raw.stdout)?.[1];
  if (mac !== undefined) return { ...base, outcome: "found", mac: mac.toLowerCase() };
  if (/^Received 0 response/m.test(raw.stdout)) return { ...base, outcome: "none" };
  if (raw.timedOut === true) return { ...base, outcome: "error", detail: "The time limit stopped arping before its count of the answers." };
  return { ...base, outcome: "error", detail: firstLine(raw.stderr) ?? firstLine(raw.stdout) ?? `arping ended with the exit code ${raw.exitCode}.` };
}

/**
 * This function makes the probe `ip.duplicate`: the ARP search for a second host with an address of this computer, from the
 * tool `arping` of iputils. The search goes to each host of the local network, so the scope must have the address.
 */
export function duplicateProbe(host: ToolHost): Probe<DuplicateInput, ToolRaw> {
  return defineProbe<DuplicateInput, ToolRaw>({
    id: "ip.duplicate",
    version: "1",
    summary: "The ARP search for a second host with an address of this computer.",
    layer: "ip",
    mode: "active",
    kinds: [IP_DUPLICATE],
    tool: "arping",
    peers: (input) => [target(toolAddress(input.address).address)],
    available: (context) => linuxTool(host, "arping", /iputils\D*(\d+)/i, "iputils", context),
    run: (input, context) => runTool(host, arpingCommand(input), context),
    parse: (raw, input): readonly Observation[] => [observe(IP_DUPLICATE, target(input.address), readArping(raw, input), { start: raw.start, end: raw.end })],
  });
}

/**
 * This function gives the IPv4 address of this computer in the network of the gateway, with its interface. It gives
 * `undefined` when no interface with a link has such an address.
 */
export function ownAddressOf(addresses: IpAddresses): DuplicateInput | undefined {
  const { gateway } = addresses;
  if (gateway === undefined || addressFamily(gateway) !== "ipv4") return undefined;
  for (const entry of addresses.interfaces) {
    const range = entry.link ? holds(entry.addresses, gateway) : undefined;
    if (range !== undefined) return { address: range.slice(0, range.indexOf("/")), interface: entry.name };
  }
  return undefined;
}
