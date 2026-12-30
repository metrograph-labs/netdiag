import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { termClasses } from "../grammar.ts";
import { FLOOR_BAR, FLOOR_CELLS, FLOOR_FILE, FLOOR_SHARES, floorCases, floorOf, floorPoint, floorText, type FloorCell, type FloorPoint } from "./floor.ts";

interface FloorFile {
  readonly bar: number;
  readonly cells: readonly { readonly cell: FloorCell; readonly floor: number | null; readonly points: readonly FloorPoint[] }[];
}

const TEXT = readFileSync(FLOOR_FILE, "utf8");
const FILE = JSON.parse(TEXT) as FloorFile;
const point = (share: number, low: number): FloorPoint => ({ share, cases: 200, hits: Math.round(200 * low), low, silent: 0, others: {} });

describe("the detection floor of a path loss", () => {
  it("is the smallest share at the bar, with each larger share at the bar too", () => {
    expect(floorOf([point(0.1, 0.5), point(0.2, 0.95), point(0.3, 0.97)])).toBe(0.2);
    // A share at the bar by chance, below a share under the bar, is not the floor.
    expect(floorOf([point(0.3, 0.97), point(0.1, 0.93), point(0.2, 0.7)])).toBe(0.3);
    expect(floorOf([point(0.1, 0.95), point(0.2, 0.5)])).toBeUndefined();
    expect(floorOf([])).toBeUndefined();
  });

  it("gives each place and each single direction the same number of cases, and each case has only the class path.loss", () => {
    for (const cell of FLOOR_CELLS) {
      const cases = floorCases(cell, 0.1);
      const counts = new Map<string, number>();
      for (const each of cases) {
        expect(termClasses(each.term)).toEqual(["path.loss"]);
        const key = JSON.stringify(each.term.stages["fault"]?.params);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      expect(counts.size).toBe(cell.direction === "both" ? 5 : 10);
      expect(new Set(counts.values()).size).toBe(1);
      expect(new Set(cases.map((each) => each.seed)).size).toBe(cases.length);
    }
  });

  it("has a file with each cell, each share and the floor of its points", () => {
    expect(FILE.bar).toBe(FLOOR_BAR);
    expect(FILE.cells.map((each) => each.cell)).toEqual(FLOOR_CELLS);
    for (const each of FILE.cells) {
      expect(each.points.map((at) => at.share)).toEqual(FLOOR_SHARES);
      expect(floorOf(each.points) ?? null).toBe(each.floor);
    }
    expect(floorText(FILE.cells.map((each) => ({ ...each.cell, floor: each.floor ?? undefined, points: each.points })))).toBe(TEXT);
  });

  it("has the values of the model at each floor and at the share below it, or at the two largest shares of a cell with no floor", async () => {
    for (const each of FILE.cells) {
      const at = each.floor === null ? each.points.length - 1 : each.points.findIndex((one) => one.share === each.floor);
      expect(at, JSON.stringify(each.cell)).toBeGreaterThan(0);
      for (const one of each.points.slice(at - 1, at + 1)) expect(await floorPoint(each.cell, one.share), JSON.stringify(each.cell)).toEqual(one);
    }
  }, 120_000);
});
