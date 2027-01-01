import { readFileSync } from "node:fs";
import { LAB_RECORD_FORMAT, STANDARD_CATALOG, type LabGate } from "@mark1russell7/netdiag";
import { describe, expect, it } from "vitest";
import type { CaseRun } from "../run.ts";
import { readBars } from "../worlds.ts";
import { KERNEL_CASES } from "./cases.ts";
import { GUEST_BARS, barsFile, barsOfCases, hostClasses, hostSignGate, ownHit } from "./host-gate.ts";
import { HOST_CASES, type HostCase } from "./hosts.ts";

const VERSION = STANDARD_CATALOG.version;
const caseOf = (id: string): HostCase => HOST_CASES.find((each) => each.id === id)!;

/** This function gives a read of a host case. The diagnosis names `predicted`, and the evidence is that of the argument. */
function read(labCase: HostCase, round: number, evidence: readonly string[], predicted: string = labCase.truth): CaseRun {
  const { truth } = labCase;
  const causes = predicted === truth ? [{ id: truth, probability: 1 }] : [{ id: predicted, probability: 0.6 }, { id: truth, probability: 0.4 }];
  const record = { format: LAB_RECORD_FORMAT, case: `${labCase.id}#${round}`, catalog: VERSION, truth, predicted, rank: predicted === truth ? 1 : 2, causes } as const;
  return { status: "read", case: labCase.id, round, visits: 1, record, evidence };
}

function gateOf(runs: readonly CaseRun[], bars: Readonly<Record<string, number>>): LabGate {
  const gate = hostSignGate(VERSION, runs, bars);
  if (gate?.tag !== "ok") throw new Error("The gate gives no result.");
  return gate.value;
}

describe("the gate of the host signs", () => {
  const link = caseOf("interface.down");
  const down = ["link.state=down@reference", "gateway.reply=none@reference"];

  it("has one sign for each host case with a fault, and none for the controls", () => {
    expect(HOST_CASES.filter((each) => each.own === undefined).map((each) => each.id)).toEqual(["host.none", "radio.none"]);
    expect(hostClasses()).toEqual(["interface.down", "address.conflict", "resolver.slow", "resolver.down", "dhcp.none", "ipv6.broken", "clock.wrong", "wifi.weak", "wifi.busy", "wifi.refused"]);
    for (const each of HOST_CASES) {
      if (each.own === undefined) continue;
      const [feature, value] = each.own.evidence.split("=");
      expect(STANDARD_CATALOG.features.get(feature!)?.values, each.id).toContain(value);
    }
  });

  it("counts a run only when the diagnosis names the class and the probe of the class gave its sign", () => {
    expect(ownHit(link, read(link, 0, down))).toBe(true);
    // The other facts still give the class, but the probe of the link gave no fact.
    expect(ownHit(link, read(link, 0, ["gateway.reply=none@reference"]))).toBe(false);
    expect(ownHit(link, read(link, 0, down, "none"))).toBe(false);
    expect(ownHit(link, { status: "no-read", case: link.id, round: 0, visits: 1, reason: "", evidence: down })).toBe(false);
    expect(ownHit(caseOf("host.none"), read(caseOf("host.none"), 0, down))).toBe(false);
  });

  it("is red when the sign is missing, and when a class with a bar has no read", () => {
    const rounds = [0, 1, 2, 3, 4];
    const bars = { "interface.down": 0.565, "gateway.down": 0.565 };
    const green = gateOf(rounds.map((round) => read(link, round, down)), bars);
    // A class with no host case is a class of the gate of the lab, and not of this gate.
    expect(green.verdicts.map((verdict) => verdict.hypothesis)).toEqual(["interface.down"]);
    expect(green.pass).toBe(true);
    expect(gateOf(rounds.map((round) => read(link, round, round === 0 ? [] : down)), bars).pass).toBe(false);
    expect(gateOf([], bars).verdicts[0]?.status).toBe("no-read");
  });

  it("gives only the bars of the classes that a run with no host case has", () => {
    const bars = barsOfCases(readBars("kernel"), KERNEL_CASES);
    expect(Object.keys(bars).sort()).toEqual([...new Set(KERNEL_CASES.map((each) => each.truth))].sort());
    expect(hostSignGate(VERSION, [], bars)).toBeUndefined();
    expect(barsOfCases(readBars("kernel"), [...KERNEL_CASES, ...HOST_CASES])).toEqual(readBars("kernel"));
  });

  it("gives the bars of the guest to a run of 5 rounds with no host case, and the file of the caller wins", () => {
    expect(barsFile(undefined, 5, false)).toBe(GUEST_BARS);
    expect(JSON.parse(readFileSync(GUEST_BARS, "utf8"))).toEqual(readBars("guest"));
    expect(barsFile("my.json", 5, false)).toBe("my.json");
    expect(barsFile(undefined, 5, true)).toBeUndefined();
    expect(barsFile(undefined, 1, false)).toBeUndefined();
  });

  it("gives no gate when no host class has a bar, and an error for a bar that is not from 0 to 1", () => {
    expect(hostSignGate(VERSION, [], { none: 0.5 })).toBeUndefined();
    expect(hostSignGate(VERSION, [], { "wifi.weak": 2 })?.tag).toBe("err");
  });
});
