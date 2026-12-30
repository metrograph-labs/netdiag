import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { faultClass, faultsOf, termClasses } from "../grammar.ts";
import { BARS_FOLDER } from "../worlds.ts";
import { SIM_BANDS, SIM_CLASSES } from "./cases.ts";
import { CASES_PER_PAIR, CLASS_PAIRS, PAIR_CLASSES, PAIR_FOUND_LIMIT, PAIR_SEEDS, pairCases, pairProblems, pairRate, pairResult, pairRuns, pairsText, pairSummary, weakPairs, type PairOutcome, type PairResult } from "./pairs.ts";
import { SIM_FIT_SETS } from "./policy.ts";
import { SIM_LIMIT_SETS, SIM_SEEDS } from "./report.ts";

describe("the plan of the pairs", () => {
  it("has each pair of two classes that one fault gives, and no class of a rule of two faults", () => {
    expect(PAIR_CLASSES).not.toContain("none");
    expect(PAIR_CLASSES).not.toContain("path.mtu");
    expect(SIM_CLASSES).toContain("path.mtu");
    expect(CLASS_PAIRS).toHaveLength((PAIR_CLASSES.length * (PAIR_CLASSES.length - 1)) / 2);
    expect(new Set(CLASS_PAIRS.map((pair) => pair.join("+"))).size).toBe(CLASS_PAIRS.length);
  });

  it("gives each case two faults with the two classes, in their bands", () => {
    const cases = pairCases(201);
    expect(cases).toHaveLength(CASES_PER_PAIR * CLASS_PAIRS.length);
    for (const each of cases) {
      expect(termClasses(each.term)).toEqual(each.classes);
      expect(faultsOf(each.term).map(faultClass).sort()).toEqual(each.classes);
      for (const choice of faultsOf(each.term))
        for (const band of SIM_BANDS.filter((one) => one.option === choice.option)) {
          const value = Number(choice.params?.[band.param]);
          expect(value, each.id).toBeGreaterThanOrEqual(band.min);
          expect(value, each.id).toBeLessThanOrEqual(band.max);
        }
    }
  });

  it("gives the same plan for the same seed, and no seed of the gate, the fits or the limits", () => {
    expect(pairCases(201)).toEqual(pairCases(201));
    expect(pairCases(202)).not.toEqual(pairCases(201));
    const used = new Set([...SIM_SEEDS, ...SIM_FIT_SETS.flat(), ...SIM_LIMIT_SETS.flat()]);
    expect(PAIR_SEEDS.filter((seed) => used.has(seed))).toEqual([]);
  });
});

describe("the result of a pair", () => {
  it("takes the first cause, and then the second", () => {
    const classes = ["dns", "tls"] as const;
    expect(pairResult(classes, ["tls", "dns"])).toBe("both");
    expect(pairResult(classes, ["tls", "path"])).toBe("one");
    expect(pairResult(classes, ["path", "dns"])).toBe("wrong");
    expect(pairResult(classes, ["none", "dns"])).toBe("none");
    expect(pairResult(classes, [])).toBe("no-read");
  });

  it("keeps a case with no read out of the counts, and names it as a problem", () => {
    const outcome = (result: PairResult): PairOutcome => ({ seed: 201, case: pairCases(201)[0]!, result, causes: [], problems: result === "no-read" ? ["No answer."] : [] });
    expect(pairRate([outcome("both"), outcome("one"), outcome("wrong"), outcome("no-read")])).toMatchObject({ cases: 3, both: 1, found: 2, wrong: 1, none: 0 });
    expect(pairRate([])).toMatchObject({ cases: 0, foundLow: 0 });
    expect(pairProblems([outcome("no-read")])[0]).toContain("No answer.");
  });
});

describe("the gate of the pairs", () => {
  it("holds the first cause of each class over the limit, and the file has the counts and the weak pairs", async () => {
    const outcomes = await pairRuns();
    expect(pairProblems(outcomes)).toEqual([]);
    expect(pairsText(outcomes)).toBe(readFileSync(new URL("pairs.json", BARS_FOLDER), "utf8"));
    expect(pairSummary(outcomes)).toContain("| all | 3250 |");
    // the gate fails when the ranking of one class goes wrong
    const broken = outcomes.map((each) => (each.case.classes.includes("server.slow") ? { ...each, result: "wrong" as const, causes: ["unknown"] } : each));
    expect(pairProblems(broken).join("\n")).toContain(`The pairs of server.slow: the first cause is one of the two faults in 0 of 250 cases. The low end 0 is under ${PAIR_FOUND_LIMIT}.`);
    expect(weakPairs(broken).length).toBeGreaterThan(weakPairs(outcomes).length);
    // The CI run 52723720214 took more than the 5 s of the default.
  }, 30_000);
});
