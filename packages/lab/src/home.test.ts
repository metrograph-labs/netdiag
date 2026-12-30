import { readFileSync } from "node:fs";
import { STANDARD_CATALOG } from "@mark1russell7/netdiag";
import { describe, expect, it } from "vitest";
import { FAULT_ATLAS } from "./atlas.ts";
import { coverage, markedPart } from "./coverage.ts";
import { HOME_END, HOME_ORDER, HOME_START, homeMarkdown, homePart, homeProblems, type HomeClass } from "./home.ts";
import { ROADMAP_FILE, labWorlds, readBars } from "./worlds.ts";

const { ladder } = coverage({ catalog: STANDARD_CATALOG, worlds: labWorlds(), atlas: FAULT_ATLAS });
/** The ladder with no bar of the kernel lab. The classes of the host cases then have a case and no bar. */
const noKernelBar = coverage({ catalog: STANDARD_CATALOG, atlas: FAULT_ATLAS, worlds: labWorlds((name) => (name === "kernel" ? {} : readBars(name))) }).ladder;
/** The ladder with no host case. */
const noHostCase = coverage({ catalog: STANDARD_CATALOG, atlas: FAULT_ATLAS, worlds: labWorlds().filter((world) => world.id !== "host") }).ladder;
const without = (id: string): readonly HomeClass[] => HOME_ORDER.filter((each) => each.id !== id);

describe("the order of the classes on E1", () => {
  it("has a bar or a reason for each class of the catalog", () => {
    expect(homeProblems(ladder)).toEqual([]);
  });

  it("tells a class of the catalog with no bar and no reason", () => {
    expect(homeProblems(ladder, without("interface.down"))).toEqual([]);
    for (const each of [noKernelBar, noHostCase]) expect(homeProblems(each, without("interface.down"))).toContain("The class interface.down of the catalog has no bar on E1 and no reason.");
    const lost = coverage({ catalog: STANDARD_CATALOG, atlas: FAULT_ATLAS, worlds: labWorlds((name) => (name === "loopback" ? {} : readBars(name))) }).ladder;
    expect(homeProblems(lost)).toContain("The class server.slow of the catalog has no bar on E1 and no reason.");
    expect(homeProblems(lost)).toContain("The class proxy.error has no bar on E1, and the order gives no reason.");
  });

  it("tells a class with a bar that keeps its reason, a class with a wrong step, and a class that is not in the ladder", () => {
    const wait = { step: "harness", reason: "The harness cannot make it." } as const;
    const extra = (each: HomeClass): string[] => homeProblems(ladder, [...without(each.id), each]);
    expect(extra({ id: "proxy.error", why: "", wait })).toEqual(["The class proxy.error has a bar on E1, and the order gives it a wait."]);
    const weak: HomeClass = { id: "wifi.weak", why: "", wait: { ...wait, step: "dispatch" } };
    expect(homeProblems(noHostCase, [...without("wifi.weak"), weak])).toContain("The class wifi.weak has the state gap on E1, and the order gives the step dispatch.");
    expect(homeProblems(noKernelBar, [...without("wifi.weak"), weak]).filter((each) => each.includes("wifi.weak"))).toEqual([]);
    expect(extra({ id: "no.class", why: "", wait })).toEqual(["The order has the class no.class, and the ladder has no such class."]);
    expect(homeProblems(ladder, [...HOME_ORDER, HOME_ORDER[0]!])).toEqual(["The order has the class wifi.weak two times."]);
  });

  it("gives one row for each class, with its place and its reason", () => {
    const rows = homeMarkdown(ladder).split("\n").filter((line) => /^\| \d/.test(line));
    expect(rows).toHaveLength(HOME_ORDER.length);
    HOME_ORDER.forEach(({ id, wait }, at) => {
      expect(rows[at]).toContain(`| ${String(at + 1)} | \`${id}\` |`);
      expect(rows[at]).toContain(wait?.reason ?? "A bar: `");
    });
  });

  it("is current in the roadmap. To correct it, start pnpm --filter @netdiag/lab roadmap", () => {
    expect(markedPart(readFileSync(ROADMAP_FILE, "utf8"), HOME_START, HOME_END)).toBe(homePart(ladder));
  });
});
