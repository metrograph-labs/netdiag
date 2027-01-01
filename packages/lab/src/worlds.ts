import { existsSync, readFileSync } from "node:fs";
import type { LabBars } from "@mark1russell7/netdiag";
import { LOOPBACK_CASES } from "./cases.ts";
import type { CoverageWorld } from "./coverage.ts";
import { KERNEL_CASES } from "./kernel/cases.ts";
import { HOST_CASES } from "./kernel/hosts.ts";
import { WHERE_CASES } from "./kernel/where.ts";
import { NETWORK_CASES } from "./network/cases.ts";
import { simWorld } from "./sim/world.ts";

// The worlds of the lab, as data for the coverage query (ND-17). A new world, for example a world of the vendor images
// on the layer E5, is one more entry of `labWorlds`. The simulated world is on the layer E0. The network lab is on the
// layers E2 (kind) and E3 (containerlab), and the kernel lab in the guest of a VM is on the layer E4. The other worlds of
// today are on the layer E1: processes and containers on one kernel.

/** The folder of the files of the bars. */
export const BARS_FOLDER: URL = new URL("../bars/", import.meta.url);

/** The file of the roadmap, with the table of the coverage. */
export const ROADMAP_FILE: URL = new URL("../../../docs/ROADMAP.md", import.meta.url);

/** The README file of the lab, with the table of the traits that each layer cannot have. */
export const README_FILE: URL = new URL("../README.md", import.meta.url);

/** The file of the gate of the coverage: the counts of the cells of the ladder. */
export const GATE_FILE: URL = new URL("../bars/coverage.json", import.meta.url);

/** The file of the ladder for the site. The site reads this file, because the harness of the query imports `node:` modules. */
export const SITE_FILE: URL = new URL("../../site/src/coverage.json", import.meta.url);

/** This function reads a file of bars of `bars/`. A world with no file has no bar, so the function then gives no bar. */
export function readBars(name: string, folder: URL = BARS_FOLDER): LabBars {
  const file = new URL(`${name}.json`, folder);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as LabBars) : {};
}

/**
 * This function gives the worlds of the lab of today. They are the simulated network, the loopback lab, the kernel lab and
 * the network lab on its two layers. The kernel lab also gives its host cases, its where cases and its runs in the guest of a VM. `bars` gives the bars of each world from the name of its file. The default reads `bars/`.
 */
export function labWorlds(bars: (name: string) => LabBars = readBars): readonly CoverageWorld[] {
  return [
    simWorld(bars("sim")),
    { id: "loopback", name: "Loopback", layer: "E1", scores: "class", traits: [], cases: LOOPBACK_CASES, bars: bars("loopback") },
    { id: "kernel", name: "Kernel", layer: "E1", scores: "class", traits: [], cases: KERNEL_CASES, bars: bars("kernel") },
    // The host cases have one gate with the other kernel cases. They are a world of their own here, because only their
    // networks have IPv6, a radio and a link that goes down. A path fault of the kernel lab has no case with IPv6.
    { id: "host", name: "Kernel, host cases", layer: "E1", scores: "class", traits: ["ipv6", "wifi", "link"], cases: HOST_CASES, bars: bars("kernel") },
    { id: "where", name: "Kernel, where cases", layer: "E1", scores: "loss-start", traits: [], cases: WHERE_CASES, bars: bars("where") },
    // The routers of the network lab have static routes, so its two worlds do not have the trait `routing`.
    { id: "network-e2", name: "Network, kind", layer: "E2", scores: "class", traits: [], cases: NETWORK_CASES, bars: bars("network-e2") },
    { id: "network-e3", name: "Network, containerlab", layer: "E3", scores: "class", traits: [], cases: NETWORK_CASES, bars: bars("network-e3") },
    // All containers of the guest are on the one kernel of the guest, so this world does not have the trait `kernel`.
    { id: "guest", name: "Kernel, VM guest", layer: "E4", scores: "class", traits: [], cases: KERNEL_CASES, bars: bars("guest") },
  ];
}
