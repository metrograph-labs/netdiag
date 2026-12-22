import { readFileSync } from "node:fs";
import type { LabBars } from "@mark1russell7/netdiag";
import { random } from "@mark1russell7/rigor-generators";
import { wilson } from "@mark1russell7/rigor-statistics";
import { describe, expect, it } from "vitest";
import { CLEAN_RATE, FALSE_FAIL_LIMIT, MOST_LOOKS, firstLook, hitsNeeded, lookDecision, lookLines, lookPlans, lookRates, looksFor, visitLooks, type LookPlan, type LookRun } from "./looks.ts";
import { visitRounds, type Visit } from "./run.ts";

const BARS = JSON.parse(readFileSync(new URL("../bars/where.json", import.meta.url), "utf8")) as LabBars;
const BAR = 0.565;
/** The count of rounds of `lab-kernel.yml`. */
const STEP = 5;

function plansOf(bars: LabBars, step = STEP): readonly LookPlan[] {
  const plans = lookPlans(bars, step);
  if (plans.tag === "err") throw new Error(plans.error.join(" "));
  return plans.value;
}

/** This function gives the chance that a gate fails, when each case has its own true hit rate. */
function gateFail(looks: Readonly<Record<string, readonly number[]>>, bars: LabBars, rate: (id: string) => number): number {
  return 1 - Object.entries(looks).reduce((chance, [id, each]) => chance * lookRates(each, bars[id]!, rate(id)).pass, 1);
}

describe("hitsNeeded and lookDecision", () => {
  it("need the fewest hits with a Wilson lower end at the bar", () => {
    expect([5, 10, 15, 20].map((reads) => hitsNeeded(reads, BAR))).toEqual([5, 9, 13, 16]);
    expect(wilson(16, 20).low).toBeGreaterThanOrEqual(BAR);
    expect(wilson(15, 20).low).toBeLessThan(BAR);
    // 5 of 5 hits have the lower end 0.566, so no count of 5 reads holds a bar of 0.6.
    expect(hitsNeeded(5, 0.6)).toBeUndefined();
  });

  it("pass at the need, ask for more below it, and fail when the hits cannot get to a later need", () => {
    const looks = [5, 10, 15, 20];
    expect(lookDecision(5, 5, looks, BAR)).toBe("pass");
    expect(lookDecision(4, 5, looks, BAR)).toBe("more");
    expect(lookDecision(1, 5, looks, BAR)).toBe("more");
    // With 0 hits, the 15 later reads give 15 hits at most, and the need at 20 reads is 16.
    expect(lookDecision(0, 5, looks, BAR)).toBe("fail");
    expect(lookDecision(15, 20, looks, BAR)).toBe("fail");
    expect(lookDecision(4, 5, [5], BAR)).toBe("fail");
  });
});

describe("lookRates", () => {
  it("gives the rates of one look of 5 reads: a clean case at 95% fails in 23% of the runs", () => {
    const rates = lookRates([5], BAR, 0.95);
    expect(rates.pass).toBeCloseTo(0.95 ** 5, 12);
    expect(rates.fail).toBeCloseTo(0.2262, 4);
    expect(rates.reads).toBeCloseTo(5, 12);
  });

  it("gives chances with the sum 1, and the same rates as seeded runs of the decisions", () => {
    const looks = [5, 10, 15, 20];
    for (const rate of [0.5, 0.8, 0.95]) {
      const exact = lookRates(looks, BAR, rate);
      expect(exact.pass + exact.fail).toBeCloseTo(1, 12);
      const r = random(`looks-${rate}`);
      const runs = 20_000;
      let passes = 0;
      let reads = 0;
      for (let i = 0; i < runs; i++) {
        let hits = 0;
        for (const look of looks) {
          for (let read = 0; read < 5; read++) if (r.chance(rate)) hits += 1;
          const decision = lookDecision(hits, look, looks, BAR);
          if (decision === "more") continue;
          reads += look;
          if (decision === "pass") passes += 1;
          break;
        }
      }
      // The slack is 4 standard errors of the runs.
      expect(Math.abs(passes / runs - exact.pass)).toBeLessThan(4 * Math.sqrt(0.25 / runs));
      expect(Math.abs(reads / runs - exact.reads)).toBeLessThan(0.2);
    }
  });

  it("holds the false passes: at a hit rate of 50%, the later looks add less than 1% to the passes", () => {
    expect(lookRates([5], BAR, 0.5).pass).toBeCloseTo(0.5 ** 5, 12);
    expect(lookRates([5, 10, 15, 20], BAR, 0.5).pass).toBeCloseTo(0.0399, 4);
    expect(lookRates([5, 10, 15, 20], BAR, 0.2).pass).toBeLessThan(0.001);
  });
});

describe("looksFor and lookPlans", () => {
  it("give the fewest looks with a false-fail rate at the limit", () => {
    const limit = FALSE_FAIL_LIMIT / 3;
    expect(looksFor(BAR, { step: STEP, limit })).toEqual({ tag: "ok", value: [5, 10, 15, 20] });
    expect(lookRates([5, 10, 15, 20], BAR, CLEAN_RATE).fail).toBeLessThanOrEqual(limit);
    expect(lookRates([5, 10, 15], BAR, CLEAN_RATE).fail).toBeGreaterThan(limit);
  });

  it("refuse a bar that is too near the clean rate", () => {
    const plans = lookPlans({ a: BAR, b: 0.94 }, STEP);
    expect(plans.tag).toBe("err");
    expect(plans.tag === "err" ? plans.error : []).toEqual([expect.stringMatching(new RegExp(`0\\.94.*${MOST_LOOKS * STEP} reads`))]);
  });

  it("keep the false-fail rate of the full gate of bars/where.json below 1%", () => {
    const plans = plansOf(BARS);
    expect(plans.map((plan) => plan.case).toSorted()).toEqual(Object.keys(BARS).toSorted());
    const looks = Object.fromEntries(plans.map((plan) => [plan.case, plan.looks]));
    expect(gateFail(looks, BARS, () => CLEAN_RATE)).toBeLessThan(FALSE_FAIL_LIMIT);
    expect(lookLines(plans).join("\n")).toContain("5, 10, 15, 20");
  });
});

describe("visitLooks", () => {
  const CASES = [{ id: "a" }, { id: "b" }];
  const PLANS = plansOf({ a: BAR, b: BAR });
  interface Run extends LookRun {
    readonly round: number;
  }
  /** This function starts the looks with fake rounds. `hit` tells the result of a case in a round. */
  const start = async (hit: (id: string, round: number) => boolean | undefined): Promise<{ runs: readonly Run[]; looks: string[] }> => {
    const looks: string[] = [];
    const visit: Visit = { status: "no-visit", reason: "" };
    const runs = await visitLooks<{ id: string }, Run>(CASES, PLANS, STEP, (cases, first, rounds) => {
      looks.push(`${cases.map((each) => each.id).join(",")}@${first}`);
      return visitRounds(
        cases,
        rounds,
        () => Promise.resolve({ visit: () => Promise.resolve(visit), close: () => Promise.resolve() }),
        (each, round): Run => {
          const result = hit(each.id, round);
          return result === undefined ? { case: each.id, round, status: "no-read" } : { case: each.id, round, status: "read", hit: result };
        },
        undefined,
        undefined,
        first,
      );
    });
    return { runs, looks };
  };
  const passes = (runs: readonly Run[]): boolean =>
    CASES.every(({ id }) => {
      const mine = runs.filter((run) => run.case === id);
      return wilson(mine.filter((run) => run.hit === true).length, mine.length).low >= BAR;
    });

  it("stops after the first look when each case has only hits", async () => {
    const { runs, looks } = await start(() => true);
    expect(looks).toEqual(["a,b@0"]);
    expect(runs).toHaveLength(10);
    expect(passes(runs)).toBe(true);
  });

  it("gives more reads only to the case with one miss, and the gate then passes", async () => {
    const { runs, looks } = await start((id, round) => id === "a" || round !== 2);
    expect(looks).toEqual(["a,b@0", "b@5"]);
    expect(runs.filter((run) => run.case === "b").map((run) => run.round)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(passes(runs)).toBe(true);
    // The first look alone is below the bar: this was the false fail.
    expect(passes(firstLook(runs, STEP))).toBe(false);
    expect(firstLook(runs, STEP)).toHaveLength(10);
  });

  it("fails a broken case, and stops when its hits cannot get to the bar", async () => {
    const none = await start((id) => id === "a");
    expect(none.looks).toEqual(["a,b@0"]);
    expect(passes(none.runs)).toBe(false);
    const half = await start((id, round) => id === "a" || round % 2 === 0);
    expect(half.looks).toEqual(["a,b@0", "b@5"]);
    expect(passes(half.runs)).toBe(false);
  });

  it("stops after a run with no read, because more reads do not make the lab good", async () => {
    const { looks } = await start((id, round) => (id === "b" && round === 1 ? undefined : round !== 0));
    expect(looks).toEqual(["a,b@0"]);
  });
});

/** The log of the changes of a gate, in a file of `bars/`. */
interface GateLog {
  readonly changes: readonly {
    readonly date: string;
    readonly looks: Readonly<Record<string, readonly number[]>>;
    readonly past: { readonly runs: number; readonly failed: number; readonly reads: Readonly<Record<string, number>>; readonly hits: Readonly<Record<string, number>> };
    readonly falseFail: { readonly clean: number; readonly past: number };
  }[];
}

describe("the log of the where gate", () => {
  const log = JSON.parse(readFileSync(new URL("../bars/where-log.json", import.meta.url), "utf8")) as GateLog;

  it("ends with the looks of today, so a change of the bars or the looks needs an entry", () => {
    expect(log.changes.at(-1)?.looks).toEqual(Object.fromEntries(plansOf(BARS).map((plan) => [plan.case, plan.looks])));
  });

  it("has the exact false-fail rates of each change, at the clean rate and at the hit rates of the past runs", () => {
    for (const { date, looks, past, falseFail } of log.changes) {
      expect(gateFail(looks, BARS, () => CLEAN_RATE), date).toBeCloseTo(falseFail.clean, 4);
      expect(gateFail(looks, BARS, (id) => past.hits[id]! / past.reads[id]!), date).toBeCloseTo(falseFail.past, 4);
    }
    expect(log.changes.at(-1)!.falseFail.clean).toBeLessThan(FALSE_FAIL_LIMIT);
  });

  it("has a rate of the past runs that agrees with the count of the failed runs", () => {
    const first = log.changes[0]!;
    expect(first.falseFail.past).toBeCloseTo(first.past.failed / first.past.runs, 3);
  });
});
