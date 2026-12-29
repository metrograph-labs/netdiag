import type { Ladder, LadderCell } from "./coverage.ts";

// The order of the fault classes with no bar on the layer E1, by the chance that a person meets them at home or in an
// office. The order tells which class gets a bar next. Each class with no bar has the step that it waits for.

/**
 * What a class with no bar on E1 waits for:
 *
 * - `dispatch`: the lab has a case of the class. A dispatch of 5 runs gives its bar.
 * - `harness`: the networks of the harness cannot make the fault yet.
 * - `fact`: the lab can make the fault, but netdiag has no fact that tells it from the other causes.
 *
 * A class that E1 cannot ever have is not in this list. The ladder gives its cell the state impossible, with the reason.
 */
export type HomeStep = "dispatch" | "harness" | "fact";

/** The step that a class with no bar on E1 waits for, and its reason. */
export interface HomeWait {
  readonly step: HomeStep;
  readonly reason: string;
}

/** A class of the order. */
export interface HomeClass {
  /** The id of the class, in the catalog or in the fault grammar. */
  readonly id: string;
  /** Why a person meets this fault at this place of the order. */
  readonly why: string;
  /** What the class waits for. A class with a bar on E1 waits for nothing. */
  readonly wait?: HomeWait | undefined;
}

/**
 * The source of the order. It is a judgement from the rules below, and not a count of real faults. No study with one
 * count for all of these classes was read. A count of the diagnoses of real networks can replace the order.
 */
export const HOME_ORDER_SOURCE: readonly string[] = [
  "The order is a judgement, and not a count of real faults. Its rules are, from the strongest to the weakest:",
  "- A fault of a part that each visit uses comes before a fault of a part that few visits use.",
  "- A fault that comes with normal use, for example distance or load, comes before a fault that needs a wrong setting or a broken part.",
  "- A fault of a part in the building comes before a fault of one server.",
];

const RADIO = "The networks of the harness have no radio. The module `mac80211_hwsim` can make one, and nobody verified it on a hosted runner.";

/** The classes with no bar on E1 when the order began, with the largest chance first. */
export const HOME_ORDER: readonly HomeClass[] = [
  { id: "wifi.weak", why: "Most devices use Wi-Fi, and distance and walls make each radio link weaker.", wait: { step: "harness", reason: RADIO } },
  { id: "wifi.busy", why: "The networks of the neighbors use the same channels, most of all in the evening.", wait: { step: "harness", reason: RADIO } },
  {
    id: "resolver.slow",
    why: "Each new page needs a resolver, and the resolver is often the small router of the home.",
    wait: { step: "fact", reason: "The catalog has no feature for the time of a DNS answer. The harness also has no step that delays only the resolver." },
  },
  {
    id: "path.queue",
    why: "One large upload fills the queue of the access link, and each other device then waits.",
    wait: { step: "fact", reason: "`tc netem` can make the queue. But netdiag sends no load, so it cannot compare the delay with a load and without one." },
  },
  {
    id: "interface.down",
    why: "A person pulls a cable, or sets a device to flight mode.",
    wait: { step: "harness", reason: "The Docker lab of the harness has no step that takes the link of the client down. Only its fabric for the layer E3 has one." },
  },
  { id: "wifi.refused", why: "A person types a wrong passphrase, or the passphrase of the network changes.", wait: { step: "harness", reason: RADIO } },
  {
    id: "dhcp.none",
    why: "A router that starts again gives no address for some minutes.",
    wait: { step: "harness", reason: "Docker sets the address of each container, so no client of the harness asks a DHCP server." },
  },
  {
    id: "path.delay",
    why: "Satellite links, mobile links and far servers have a long delay on each visit.",
    wait: { step: "fact", reason: "`tc netem` can make the delay. But netdiag does not know the normal delay of a path, so it cannot tell a fault from a far server." },
  },
  {
    id: "ipv6.broken",
    why: "Many providers give IPv6, and a wrong router setting breaks it with no sign, because IPv4 still works.",
    wait: { step: "harness", reason: "The networks of the harness have no IPv6." },
  },
  {
    id: "server.limit",
    why: "Many persons of one office have one public address, so a server counts them as one client.",
    wait: { step: "fact", reason: "The feature `http.status` does not tell the status 429 from the other client errors." },
  },
  { id: "proxy.error", why: "Some offices send each request through a proxy, and the proxy can fail." },
  {
    id: "clock.wrong",
    why: "A device with an empty battery starts with a wrong date, and each certificate then looks wrong.",
    wait: { step: "harness", reason: "All containers of one host have the one clock of its kernel. A library can give one process a different time, and the harness has no step for it." },
  },
  {
    id: "address.conflict",
    why: "Two devices get the same address when a person sets one by hand.",
    wait: { step: "harness", reason: "Docker does not give one address to two containers of one network." },
  },
  {
    id: "proxy.auth",
    why: "Some offices have a proxy that asks for a sign-in.",
    wait: { step: "fact", reason: "netdiag sends no request through the proxy that the system names, so it does not see the status 407." },
  },
  {
    id: "dns.blocked",
    why: "Some networks let DNS queries go only to their own resolver.",
    wait: { step: "fact", reason: "netdiag asks one resolver in each visit. The fault shows only against a second resolver." },
  },
];

/** This function gives the cell of a class on E1. */
function cellOf(ladder: Ladder, id: string): LadderCell | undefined {
  return ladder.rows.find((row) => row.id === id)?.cells.find((cell) => cell.layer === "E1");
}

/**
 * This function gives the problems of the order against the ladder. A class of the catalog needs a bar on E1 or a wait.
 * A class with a bar waits for nothing. Only a class with a case and no bar waits for a dispatch.
 */
export function homeProblems(ladder: Ladder, order: readonly HomeClass[] = HOME_ORDER): string[] {
  const problems: string[] = [];
  const known = new Set<string>();
  for (const { id, wait } of order) {
    if (known.has(id)) problems.push(`The order has the class ${id} two times.`);
    known.add(id);
    const state = cellOf(ladder, id)?.state;
    if (state === undefined) problems.push(`The order has the class ${id}, and the ladder has no such class.`);
    else if (state === "covered" && wait !== undefined) problems.push(`The class ${id} has a bar on E1, and the order gives it a wait.`);
    else if (state !== "covered" && wait === undefined) problems.push(`The class ${id} has no bar on E1, and the order gives no reason.`);
    else if (wait !== undefined && (state === "no-bar") !== (wait.step === "dispatch")) problems.push(`The class ${id} has the state ${state} on E1, and the order gives the step ${wait.step}.`);
  }
  for (const row of ladder.rows) {
    const state = cellOf(ladder, row.id)?.state;
    if (row.kind === "class" && state !== "covered" && state !== "impossible" && !known.has(row.id)) problems.push(`The class ${row.id} of the catalog has no bar on E1 and no reason.`);
  }
  return problems;
}

const STEP_TEXT: Readonly<Record<HomeStep, string>> = {
  dispatch: "Waits for a dispatch.",
  harness: "Waits for the harness.",
  fact: "Waits for a fact of netdiag.",
};

/** This function gives the order as Markdown: its source, and a table with the state of each class on E1. */
export function homeMarkdown(ladder: Ladder, order: readonly HomeClass[] = HOME_ORDER): string {
  const lines = [...HOME_ORDER_SOURCE.slice(0, 1), "", ...HOME_ORDER_SOURCE.slice(1), "", "| Place | Class | Why a person meets it | The bar on E1 |", "| ---: | --- | --- | --- |"];
  order.forEach(({ id, why, wait }, at) => {
    const cases = (cellOf(ladder, id)?.worlds ?? []).flatMap((world) => world.cases.map((each) => `\`${each}\``));
    lines.push(`| ${String(at + 1)} | \`${id}\` | ${why} | ${wait === undefined ? `A bar: ${cases.join(", ")}.` : `${STEP_TEXT[wait.step]} ${wait.reason}`} |`);
  });
  return `${lines.join("\n")}\n`;
}

/** The line before the part of the order in the roadmap. */
export const HOME_START = "<!-- home:start. The command `pnpm --filter @netdiag/lab roadmap` writes this part. Do not edit it. -->";
/** The line after the part of the order in the roadmap. */
export const HOME_END = "<!-- home:end -->";

/** This function gives the part of the roadmap between the marker lines of the order, with a blank line before and after it. */
export function homePart(ladder: Ladder): string {
  return `\n${homeMarkdown(ladder)}\n`;
}
