import { firstArm, limitVerdict, type PairedTime } from "@mark1russell7/rigor-bench";
import { describe, expect, it } from "vitest";
import { HTTP_PROBE, STANDARD_CATALOG, STANDARD_FEATURES, featuresOf } from "../index.ts";
import { repeatedLikelihood } from "./model.ts";
import { tableOf, type RowVariant } from "./next.ts";

// The gate of the joint table of a probe. The table must equal the plain product of each joint value, bit for bit. It
// must also take less than 0.4 of the time of that product. Only CI examines the time, with the paired rounds of
// `rigor-bench`. The flat loops take from 0.17 to 0.3, with and without the
// coverage of the tests. The recursive walk before them took from 0.47 to 0.79.

const observes = featuresOf(HTTP_PROBE.kinds.map((kind) => kind.kind)).map((feature) => ({ feature, primary: true }));
const rows: readonly (readonly RowVariant[])[] = STANDARD_CATALOG.hypotheses.slice(0, 8).map(({ id }) => [{ cause: id, weight: 0.7, reach: undefined, degree: undefined }]);

/** This function gives the table with one full product for each joint value. No feature is in the candidate two times. */
function plainTable(): number[][] {
  const features = observes.flatMap(({ feature }) => STANDARD_FEATURES.filter((each) => each.id === feature));
  const joint = features.reduce((count, feature) => count * feature.values.length, 1);
  return rows.map((variants) => {
    const row = new Array<number>(joint).fill(0);
    for (const { cause, weight } of variants) {
      const chances = features.map((feature) => feature.values.map((value) => repeatedLikelihood(feature, STANDARD_CATALOG.likelihood(cause, feature.id, value, true), 0, 0)));
      for (let index = 0; index < joint; index += 1) {
        let p = weight;
        let stride = joint;
        for (const values of chances) {
          stride /= values.length;
          p *= values[Math.floor(index / stride) % values.length] ?? 0;
        }
        row[index] = (row[index] ?? 0) + p;
      }
    }
    return row;
  });
}

const fastTable = (): number[][] => tableOf(STANDARD_CATALOG, rows, observes, new Map());
const timeOf = (run: () => unknown): number => {
  const start = performance.now();
  run();
  return performance.now() - start;
};

describe("the joint table of the HTTPS request", () => {
  it("equals the plain product of each joint value, bit for bit", () => {
    const [fast, plain] = [fastTable(), plainTable()];
    expect(fast.map((row) => row.length)).toEqual(rows.map(() => 32400));
    expect(fast.reduce((count, row, at) => count + row.filter((p, index) => p !== plain[at]?.[index]).length, 0)).toBe(0);
  });

  it.runIf(process.env["CI"] !== undefined)("takes less than 0.4 of the time of the plain product", () => {
    // Arm `a` is the plain product. The A/A arm runs the plain product two times, so a noisy computer widens the bound. The first 5 rounds warm the code.
    const rounds = (arm: () => unknown): PairedTime[] =>
      Array.from({ length: 30 }, (_, round): PairedTime => {
        const first = firstArm(round, 0);
        const early = timeOf(first === "a" ? plainTable : arm);
        const late = timeOf(first === "a" ? arm : plainTable);
        return { case: "https", round, first, a: first === "a" ? early : late, b: first === "a" ? late : early };
      }).slice(5);
    const verdict = limitVerdict(rounds(fastTable), rounds(plainTable), { limit: 0.4, aaFrom: "rounds" });
    expect(verdict.outcome, verdict.reason).toBe("within");
  });
});
