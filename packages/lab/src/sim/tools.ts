import type { FakeClock } from "@mark1russell7/algebra/clock";
import type { ToolHost, ToolOutput } from "@mark1russell7/netdiag/tools";
import { SIM_ADDRESSES, type Family, type Fate, type SimNetwork } from "./network.ts";

// The tools of the simulated client: the `ping` and the `arping` of iputils, the `ip` of iproute2, and the `iw` and the
// `wpa_cli` of Linux. Each run gives the text that the real
// tool writes for the fate of its packets in the model of `network.ts`. Thus the real adapters of netdiag read it: the
// ping probe, the search for the MTU, the two address probes, and the Wi-Fi probe. A run moves the fake clock by the time of the real tool.

/** The bytes of the IP header and of the ICMP header of an echo request, for each family. */
const ECHO_HEADER: Readonly<Record<Family, number>> = { 4: 28, 6: 48 };

/** The TTL or the hop limit that a host gives to its echo replies. */
const REPLY_TTL = 64;

/** The name of the radio interface of the client. */
export const WIFI_INTERFACE = "wlan0";

/** The name of the cable interface of the client. */
export const WIRED_INTERFACE = "eth0";

const ok = (stdout: string): ToolOutput => ({ exitCode: 0, stdout, stderr: "" });

/** This function gives the value of an option of an argument list, or `undefined`. */
function option(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index < 0 ? undefined : args[index + 1];
}

/** One answer to an echo request: its time after the start of the run, and its line of output. */
interface Answer {
  readonly at: number;
  readonly kind: "reply" | "error";
  readonly line: string;
  readonly toStderr?: boolean | undefined;
}

/**
 * This function gives the tool host of the simulated client. It operates as Linux with the tools of this module. Each
 * other command gives exit code 127, as a shell gives for a command that is not installed.
 */
export function simTools(net: SimNetwork, clock: FakeClock): ToolHost {
  return {
    platform: "linux",
    run(command, args) {
      const output = runOf(net, command, args);
      clock.block(output.ms);
      return Promise.resolve(output.result);
    },
  };
}

function runOf(net: SimNetwork, command: string, args: readonly string[]): { readonly ms: number; readonly result: ToolOutput } {
  if (command === "ping") {
    if (args.length === 1 && args[0] === "-V") return { ms: 2, result: ok("ping from iputils 20240117\n") };
    return ping(net, args);
  }
  if (command === "arping") {
    if (args.length === 1 && args[0] === "-V") return { ms: 2, result: ok("arping from iputils 20240117\n") };
    return arping(net, args);
  }
  if (command === "ip") return { ms: 2, result: args[0] === "-V" ? ok("ip utility, iproute2-6.9.0, libbpf 1.4.1\n") : ok(ipAddresses(net)) };
  if (command === "iw") return { ms: 5, result: iw(net, args) };
  if (command === "wpa_cli") return { ms: 5, result: wpaNetworks(net) };
  return { ms: 1, result: { exitCode: 127, stdout: "", stderr: `${command}: command not found\n` } };
}

/** The fate of one echo request as an answer of iputils, or `undefined` when no answer comes. */
function answerOf(fate: Fate, sentAt: number, seq: number, address: string, payload: number, ttl: number, family: Family, known: { mtu?: number }): Answer | undefined {
  switch (fate.fate) {
    case "arrive":
      return { at: sentAt + fate.ms, kind: "reply", line: `${payload + 8} bytes from ${address}: icmp_seq=${seq} ttl=${ttl} time=${fate.ms.toFixed(fate.ms < 10 ? 2 : 1)} ms` };
    case "lost":
      return undefined;
    case "unreachable": {
      const detail = fate.code === "no-route" ? "Destination unreachable: No route" : fate.code === "net" ? "Destination Net Unreachable" : "Destination Host Unreachable";
      return { at: sentAt + fate.ms, kind: "error", line: `From ${fate.from} icmp_seq=${seq} ${detail}` };
    }
    case "too-big": {
      // The first message sets the MTU of the path in the cache of the kernel. Each later send fails at once on the
      // client, and iputils writes a local error.
      if (known.mtu === fate.mtu) return { at: sentAt + 0.05, kind: "error", line: `ping: local error: message too long, mtu=${fate.mtu}`, toStderr: true };
      known.mtu = fate.mtu;
      const detail = family === 4 ? `Frag needed and DF set (mtu = ${fate.mtu})` : `Packet too big: mtu=${fate.mtu}`;
      return { at: sentAt + fate.ms, kind: "error", line: `From ${fate.from} icmp_seq=${seq} ${detail}` };
    }
    case "reset":
      return undefined;
  }
}

/**
 * The `ping` of iputils with a deadline (`-w`). It sends one request each interval until the deadline, and it stops
 * when the count of replies and errors is complete. Thus a path with loss gets more requests than the count.
 */
function ping(net: SimNetwork, args: readonly string[]): { readonly ms: number; readonly result: ToolOutput } {
  const address = args.at(-1) ?? "";
  const family: Family = address.includes(":") ? 6 : 4;
  const count = Number(option(args, "-c") ?? "4");
  const intervalMs = Number(option(args, "-i") ?? "1") * 1000;
  const deadlineMs = Number(option(args, "-w") ?? "10") * 1000;
  const payload = Number(option(args, "-s") ?? "56");
  const df = option(args, "-M") === "do";
  const local = net.localError(family);
  if (local !== undefined) return { ms: 0.2, result: { exitCode: 2, stdout: "", stderr: `ping: connect: ${local}\n` } };
  const end = net.endOf(address);
  const size = payload + ECHO_HEADER[family];
  const hops = end === undefined ? [] : net.hops(end);
  const ttl = REPLY_TTL - hops.filter((hop) => hop.router !== undefined).length;
  const known: { mtu?: number } = {};
  const answers: (Answer & { readonly seq: number })[] = [];
  const sends: number[] = [];
  for (let sentAt = 0, seq = 1; sentAt < deadlineMs; sentAt += intervalMs, seq++) {
    sends.push(sentAt);
    if (end === undefined) continue;
    const packet = { end, family, kind: "echo", size, df } as const;
    const answer = answerOf(net.roundTrip(packet, { ...packet, df: false }, hops), sentAt, seq, address, payload, ttl, family, known);
    if (answer !== undefined) answers.push({ ...answer, seq });
  }
  answers.sort((a, b) => a.at - b.at);
  const enough = answers[count - 1];
  const stop = enough === undefined ? deadlineMs : Math.min(deadlineMs, enough.at);
  const sent = sends.filter((at) => at <= stop).length;
  const shown = answers.filter((each) => each.at <= stop);
  const replies = shown.filter((each) => each.kind === "reply");
  const errors = shown.length - replies.length;
  const loss = sent === 0 ? 0 : Math.round((100 * (sent - replies.length)) / sent);
  const lines = [`PING ${address} (${address}) ${payload}(${size}) bytes of data.`, ...shown.filter((each) => each.toStderr !== true).map((each) => each.line), "", `--- ${address} ping statistics ---`];
  const lastSend = sends.filter((at) => at <= stop).at(-1) ?? 0;
  lines.push(`${sent} packets transmitted, ${replies.length} received${errors > 0 ? `, +${errors} errors` : ""}, ${loss}% packet loss, time ${Math.round(lastSend)}ms`);
  if (replies.length > 0) {
    const times = replies.map((each) => Number(/time=([\d.]+)/.exec(each.line)?.[1] ?? "0"));
    const mean = times.reduce((sum, each) => sum + each, 0) / times.length;
    const mdev = Math.sqrt(times.reduce((sum, each) => sum + (each - mean) ** 2, 0) / times.length);
    lines.push(`rtt min/avg/max/mdev = ${[Math.min(...times), mean, Math.max(...times), mdev].map((each) => each.toFixed(3)).join("/")} ms`);
  }
  const stderr = shown.filter((each) => each.toStderr === true).map((each) => `${each.line}\n`).join("");
  return { ms: stop, result: { exitCode: replies.length > 0 ? 0 : 1, stdout: `${lines.join("\n")}\n`, stderr } };
}

/** The MAC address of the second host with the address of the client. */
export const SECOND_MAC = "02:00:00:00:00:99";

/** The `arping -D` of iputils. It stops at the first answer, or at the end of its time. */
function arping(net: SimNetwork, args: readonly string[]): { readonly ms: number; readonly result: ToolOutput } {
  const address = args.at(-1) ?? "";
  const head = `ARPING ${address} from 0.0.0.0 ${option(args, "-I") ?? ""}\n`;
  if (!net.duplicate || address !== SIM_ADDRESSES.client[4]) return { ms: 1000 * Number(option(args, "-w") ?? "3"), result: ok(`${head}Sent 2 probes (2 broadcast(s))\nReceived 0 response(s)\n`) };
  return { ms: 1, result: { exitCode: 1, stdout: `${head}Unicast reply from ${address} [${SECOND_MAC}]  0.712ms\nSent 1 probes (1 broadcast(s))\nReceived 1 response(s)\n`, stderr: "" } };
}

/** The JSON of `ip -j addr show`: the loopback interface, and the interface of the client with its flags and its addresses. */
function ipAddresses(net: SimNetwork): string {
  const flags = net.adminDown ? ["BROADCAST", "MULTICAST"] : net.carrierDown || net.refused ? ["NO-CARRIER", "BROADCAST", "MULTICAST", "UP"] : ["BROADCAST", "MULTICAST", "UP", "LOWER_UP"];
  const info = (family: "inet" | "inet6", local: string, prefixlen: number): object => ({ family, local, prefixlen, scope: "global" });
  // A cable that is out keeps the address. A radio with no network never got one.
  const bare = net.adminDown || net.refused;
  const addresses = [...(bare || net.noLease ? [] : [info("inet", SIM_ADDRESSES.client[4], 24)]), ...(bare || !net.setup.ipv6 ? [] : [info("inet6", SIM_ADDRESSES.client[6], 64)])];
  const own = { ifindex: 3, ifname: net.setup.medium === "wifi" ? WIFI_INTERFACE : WIRED_INTERFACE, flags, mtu: 1500, link_type: "ether", addr_info: addresses };
  return `${JSON.stringify([{ ifindex: 1, ifname: "lo", flags: ["LOOPBACK", "UP", "LOWER_UP"], mtu: 65_536, link_type: "loopback", addr_info: [info("inet", "127.0.0.1", 8)] }, own])}\n`;
}

/** The `wpa_cli list_networks` of wpa_supplicant. It marks a network that refused the client with `[TEMP-DISABLED]`. */
function wpaNetworks(net: SimNetwork): ToolOutput {
  if (net.setup.medium !== "wifi") return { exitCode: 255, stdout: "", stderr: `Failed to connect to non-global ctrl_ifname: ${WIFI_INTERFACE}  error: No such file or directory\n` };
  const flags = net.refused ? "[TEMP-DISABLED]" : net.adminDown || net.carrierDown ? "" : "[CURRENT]";
  return ok(`network id / ssid / bssid / flags\n0\tsim-net\tany\t${flags}\n`);
}

/**
 * The `iw` of Linux for the commands of the Wi-Fi probe: `--version`, `dev`, `dev <name> link`, `dev <name> survey dump` and
 * `dev <name> scan dump`.
 */
function iw(net: SimNetwork, args: readonly string[]): ToolOutput {
  if (args[0] === "--version") return ok("iw version 6.9\n");
  const wifi = net.setup.medium === "wifi";
  if (args.length === 1 && args[0] === "dev") {
    if (!wifi) return ok("");
    // An interface that is down has no channel.
    const channel = net.adminDown || net.carrierDown || net.refused ? "" : "\t\tchannel 44 (5220 MHz), width: 80 MHz, center1: 5210 MHz\n";
    return ok(`phy#0\n\tInterface ${WIFI_INTERFACE}\n\t\tifindex 3\n\t\twdev 0x1\n\t\taddr 02:00:00:00:00:20\n\t\ttype managed\n${channel}\t\ttxpower 22.00 dBm\n`);
  }
  if (!wifi || args[1] !== WIFI_INTERFACE) return { exitCode: 237, stdout: "", stderr: `command failed: No such device (-19)\n` };
  if (args[2] === "link") {
    if (net.adminDown || net.carrierDown || net.refused) return ok("Not connected.\n");
    const signal = net.signalDbm();
    const rate = signal < -75 ? "29.3 MBit/s VHT-MCS 1 80MHz VHT-NSS 1" : "866.7 MBit/s VHT-MCS 9 80MHz short GI VHT-NSS 2";
    return ok(
      `Connected to 02:00:00:00:00:01 (on ${WIFI_INTERFACE})\n\tSSID: sim-net\n\tfreq: 5220\n\tRX: 1048576 bytes (1024 packets)\n\tTX: 524288 bytes (512 packets)\n\tsignal: ${signal} dBm\n\trx bitrate: ${rate}\n\ttx bitrate: ${rate}\n\tbss flags: short-slot-time\n\tdtim period: 1\n\tbeacon int: 100\n`,
    );
  }
  if (args[2] === "survey" && args[3] === "dump") {
    return ok(`Survey data from ${WIFI_INTERFACE}\n\tfrequency:\t\t\t5200 MHz\nSurvey data from ${WIFI_INTERFACE}\n\tfrequency:\t\t\t5220 MHz [in use]\n\tnoise:\t\t\t\t-95 dBm\n\tchannel active time:\t\t1000 ms\n\tchannel busy time:\t\t120 ms\n`);
  }
  if (args[2] === "scan" && args[3] === "dump") {
    if (net.adminDown || net.carrierDown) return ok("");
    return ok(`BSS 02:00:00:00:00:01(on ${WIFI_INTERFACE})${net.refused ? "" : " -- associated"}\n\tfreq: 5220.0\n\tsignal: -50.00 dBm\n\tSSID: sim-net\n\tBSS Load:\n\t\t * station count: 1\n\t\t * channel utilisation: ${net.channelUse()}/255\n\t\t * available admission capacity: 0 [*32us]\n`);
  }
  return { exitCode: 1, stdout: "", stderr: "Usage:\tiw [options] command\n" };
}
