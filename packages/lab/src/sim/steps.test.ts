import { readFileSync } from "node:fs";
import { STANDARD_CATALOG } from "@mark1russell7/netdiag";
import { describe, expect, it } from "vitest";
import { caseVariant, SIM_HARM_LIMIT } from "./report.ts";
import { hasGain, lossBorders, STEP_CASES, STEP_GROUPS, STEP_OPEN, STEP_PRICE, STEP_PRICES, STEP_PROBES, stepCases, stepRow, STEPS_FILE, stepsText, type StepGroup, type StepRow } from "./steps.ts";

const TEXT = readFileSync(STEPS_FILE, "utf8");
const FILE = JSON.parse(TEXT) as { readonly price: number; readonly rows: readonly StepRow[] };
const row = (group: StepGroup, price: number | null): StepRow => {
  const found = FILE.rows.find((each) => each.group === group && each.price === price);
  if (found === undefined) throw new Error(`The file has no row of ${group} at the price ${price}.`);
  return found;
};

describe("the choice between a probe and an action", () => {
  it("puts the cases of a loss on the two sides of each border of the actions", () => {
    for (const group of ["path.loss", "wifi.weak"] as const) {
      const borders = lossBorders(group);
      expect(borders.map((each) => each.toFixed(3))).toEqual(["0.225", "0.600"]);
      const degrees = new Set(stepCases(group).map((each) => caseVariant(each, STANDARD_CATALOG)?.degree));
      expect([...degrees].sort()).toEqual(["loss-15", "loss-30", "loss-50", "loss-70"]);
    }
  });

  it("has a file with each group at each price", () => {
    expect(FILE.price).toBe(STEP_PRICE);
    expect(FILE.rows.map((each) => [each.group, each.price])).toEqual(STEP_GROUPS.flatMap((group) => STEP_PRICES.map((price) => [group, price])));
    for (const each of FILE.rows) {
      expect(each.cases, each.group).toBe(STEP_CASES[each.group]);
      expect(each.probes).toBeLessThanOrEqual(STEP_PROBES);
      if (each.price === null) expect(each.probes).toBe(0);
    }
    expect(stepsText(FILE.rows)).toBe(TEXT);
  });

  it("has a gain from the probes in each group that is not in the list of the open groups", () => {
    expect(STEP_GROUPS.filter((group) => !hasGain(FILE.rows, group))).toEqual(STEP_OPEN);
  });

  it("asks the certificate logs after each private root, and then gives the correct action", () => {
    const { correct, cases, harmful, started } = row("private-root", STEP_PRICE);
    expect({ correct, harmful, logs: started["target.logs"] }).toEqual({ correct: cases, harmful: 0, logs: cases });
    expect(row("private-root", null).correct).toBeLessThan(cases);
  });

  it("keeps the harm below the limit in each group that has a gain", () => {
    for (const group of STEP_GROUPS) if (!STEP_OPEN.includes(group)) expect(row(group, STEP_PRICE).harmHigh, group).toBeLessThanOrEqual(SIM_HARM_LIMIT);
  });

  it("has the values of the model with no probe, and at the price of the gate in the groups with a gain", async () => {
    for (const group of STEP_GROUPS) {
      expect(await stepRow(group, null), group).toEqual(row(group, null));
      if (!STEP_OPEN.includes(group)) expect(await stepRow(group, STEP_PRICE), group).toEqual(row(group, STEP_PRICE));
    }
    // The CI run 52723720214 took 500 s with 28 classes, before the table of the probes used flat loops.
  }, 600_000);
});
