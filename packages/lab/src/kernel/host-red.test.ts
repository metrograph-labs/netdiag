import { STANDARD_CATALOG, type LabGate } from "@mark1russell7/netdiag";
import { wilson } from "@mark1russell7/rigor-statistics";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hostClasses, hostSignGate } from "./host-gate.ts";
import { HOST_CASES } from "./hosts.ts";
import { probeOfLine, replayHosts, type HostVisit } from "./replay.ts";

// The visits are the file `hosts.ndjson` of one run of the kernel lab in CI, with no change. The diagnosis of this test
// is new at each run, so a change to a reader or to the catalog shows here before the lab runs.
const visits = readFileSync(new URL("../../bars/hosts.visits.ndjson", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line) as HostVisit);

/** The lower Wilson end of a class with a hit in each read. It is the highest bar that these visits can pass. */
const bars = Object.fromEntries(
  hostClasses().map((label) => {
    const support = visits.filter((visit) => HOST_CASES.find((each) => each.id === visit.case)?.truth === label).length;
    return [label, Math.floor(wilson(support, support).low * 1000) / 1000];
  }),
);

function gateWithout(off: readonly string[]): LabGate {
  const gate = hostSignGate(STANDARD_CATALOG.version, replayHosts(visits, STANDARD_CATALOG, off), bars);
  if (gate?.tag !== "ok") throw new Error("The gate gives no result.");
  return gate.value;
}

const redClasses = (gate: LabGate): string[] => gate.verdicts.filter((verdict) => verdict.status !== "pass").map((verdict) => verdict.hypothesis);

describe("the recorded visits of the host cases", () => {
  it("have five rounds of each case, and each class passes its bar", () => {
    for (const each of HOST_CASES) expect(visits.filter((visit) => visit.case === each.id).map((visit) => visit.round), each.id).toEqual([0, 1, 2, 3, 4]);
    expect(redClasses(gateWithout([]))).toEqual([]);
  });

  it.each(hostClasses())("make the gate red for %s when its probe is off", (label) => {
    const probes = [...new Set(HOST_CASES.flatMap((each) => (each.truth === label && each.own !== undefined ? [each.own.probe] : [])))];
    expect(probes).toHaveLength(1);
    expect(visits.some((visit) => visit.events.some((line) => probeOfLine(line) === probes[0]))).toBe(true);
    const verdict = gateWithout(probes).verdicts.find((each) => each.hypothesis === label);
    expect(verdict).toMatchObject({ status: "fail", support: visits.filter((visit) => HOST_CASES.find((each) => each.id === visit.case)?.truth === label).length });
    expect(verdict?.low).toBeLessThan(0.05);
  });

  it("make the gate red only for the classes that need the probe", () => {
    expect(redClasses(gateWithout(["link.state"]))).toEqual(["interface.down"]);
    expect(redClasses(gateWithout(["ip.duplicate"]))).toEqual(["address.conflict"]);
    expect(redClasses(gateWithout(["ip.address"]))).toEqual(["dhcp.none"]);
    expect(redClasses(gateWithout(["wifi.link"]))).toEqual(["wifi.weak", "wifi.busy", "wifi.refused"]);
  });
});
