import { describe, expect, it } from "vitest";
import { FRESH_SEED_COUNT, FRESH_SEED_LOW, freshDrops, freshSeeds, freshSummary, READ_SEEDS, readFresh } from "./fresh.ts";
import { SIM_ROTATIONS, type SimCase, type SimHistory } from "./cases.ts";
import { GRAMMAR_ENGINE, NO_FAULT, type FaultTerm } from "../grammar.ts";
import { actionLimits, actionRates, type SimCalibration, type SimOutcome } from "./report.ts";

const HEALTHY: FaultTerm = { space: GRAMMAR_ENGINE, stages: {} };
const PLAIN: SimCase = { id: "test", truth: NO_FAULT, signs: [], term: HEALTHY, medium: "wired", ipv6: false, history: "known", logs: false, seed: "fresh-test:1" };
const COMMIT = "ab0ce447c1f0d2b5a6e8f9900112233445566778";

describe("the fresh seeds of a commit", () => {
  it("are different seeds that no fit, no limit and no gate reads", () => {
    const seeds = freshSeeds(COMMIT);
    expect(new Set(seeds).size).toBe(FRESH_SEED_COUNT);
    expect(seeds.filter((seed) => READ_SEEDS.includes(seed))).toEqual([]);
    // The least fresh seed is over each seed that a fit, a limit or the gate reads. Thus no commit gives one of them.
    expect(Math.max(...READ_SEEDS)).toBeLessThan(FRESH_SEED_LOW);
    expect(Math.min(...seeds)).toBeGreaterThanOrEqual(FRESH_SEED_LOW);
  });

  it("come from the commit only", () => {
    expect(freshSeeds(COMMIT)).toEqual(freshSeeds(COMMIT));
    expect(freshSeeds(COMMIT)).not.toEqual(freshSeeds(COMMIT.replace("a", "b")));
    for (const bad of ["", "main", "HEAD", `${COMMIT}\n`]) expect(() => freshSeeds(bad)).toThrow(RangeError);
  });
});

describe("the gate of the fresh seeds", () => {
  const outcome = (right: boolean, history: SimHistory = "known", harmful = false): SimOutcome => {
    const taken = right ? "none" : "back-off";
    return { seed: 1, case: { ...PLAIN, history }, predicted: undefined, visits: 1, action: { taken, correct: "none", harmful, confidence: 1, probabilities: { [taken]: 1 } } };
  };
  const set = (count: number, wrong: number, harmful = false) => {
    const outcomes = Array.from({ length: count }, (_, i) => outcome(i >= wrong, i % 2 === 0 ? "known" : "rotated", harmful && i < wrong));
    return { outcomes, rotations: SIM_ROTATIONS.flatMap((history) => Array.from({ length: 200 }, () => outcome(true, history))) };
  };
  const calibration: SimCalibration = { cases: 1, top: 1, kinds: 1, unsureCases: 1, unsure: 1, bins: [] };
  const gate = set(400, 4);
  // One limit set has no spread, thus the limit is the low end of the gate seeds.
  const limits = actionLimits("test", [[1]], [actionRates(gate.outcomes)], [calibration]);

  it("passes a set with the rates of the gate seeds", () => {
    expect(readFresh(gate, set(400, 4), limits).problems).toEqual([]);
  });

  it("gives a note, not a problem, for a class that is under its limit by chance", () => {
    const reading = readFresh(gate, set(400, 6), limits);
    expect(reading.problems).toEqual([]);
    expect(reading.notes).toEqual(expect.arrayContaining([expect.stringMatching(/^The class none has the correct low end .* is not lower than on the gate seeds by the test\.$/)]));
  });

  it("gives a problem for a rule that fits only the gate seeds", () => {
    const fresh = set(400, 60);
    expect(freshDrops(gate.outcomes, fresh.outcomes)).toEqual([expect.objectContaining({ label: "none", gate: 0.99, fresh: 0.85, drop: true })]);
    expect(readFresh(gate, fresh, limits).problems).toEqual(expect.arrayContaining([expect.stringMatching(/^The class none has the correct low end .* under its limit /), expect.stringMatching(/^The false actions on healthy targets /)]));
    // A better set is not a drop.
    expect(freshDrops(fresh.outcomes, gate.outcomes)[0]?.drop).toBe(false);
  });

  it("holds the harm and the rotations with no test of a drop", () => {
    const fresh = readFresh(set(400, 60, true), set(400, 60, true), limits);
    expect(fresh.problems).toEqual(expect.arrayContaining([expect.stringMatching(/^The harmful actions of the class none /)]));
    expect(readFresh(gate, { ...gate, rotations: [] }, limits).problems).toHaveLength(SIM_ROTATIONS.length);
  });

  it("shows the commit, the seeds and the classes in the summary", () => {
    const text = freshSummary(COMMIT, freshSeeds(COMMIT), readFresh(gate, set(400, 60), limits));
    expect(text).toContain(COMMIT);
    expect(text).toContain("| none | 99.0 % | 85.0 % |");
    expect(text).toContain("- Problem: ");
  });
});
