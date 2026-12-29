import { STANDARD_CATALOG } from "@mark1russell7/netdiag";
import type { MatrixSquare } from "@mark1russell7/rigor-testkit/rigs";
import { describe, expect, it, vi } from "vitest";
import { coverage, type LadderCell } from "./coverage.ts";
import { LAB_LAYERS, LAYER_LIMITS } from "./ladder.ts";
import { labWorlds } from "./worlds.ts";

// The ladder has no rule of its own for the state of a cell or for its limits. Here `rigMatrix` gives one changed square,
// and the ladder must follow it. A local rule in `coverage.ts` ignores the changed square, so these tests then fail.

const change = vi.hoisted(() => ({ square: undefined as Partial<MatrixSquare> | undefined }));

vi.mock("@mark1russell7/rigor-testkit/rigs", async (original) => {
  const rigs = await original<typeof import("@mark1russell7/rigor-testkit/rigs")>();
  const rigMatrix: typeof rigs.rigMatrix = (map, rows, columns) =>
    rigs.rigMatrix(map, rows, columns).map((row) => row.map((square) => (square.row === "path.loss" && square.column === "E1" ? { ...square, ...change.square } : square)));
  return { ...rigs, rigMatrix };
});

/** This function gives the cell of `path.loss` on E1 when `rigMatrix` gives the changed square. */
function cellWith(square: Partial<MatrixSquare> | undefined): LadderCell | undefined {
  change.square = square;
  const { ladder } = coverage({ catalog: STANDARD_CATALOG, worlds: labWorlds() });
  return ladder.rows.find((row) => row.id === "path.loss")?.cells[LAB_LAYERS.indexOf("E1")];
}

describe("the source of the ladder", () => {
  it("gets the state of a cell from the square of rigMatrix", () => {
    expect(cellWith(undefined)?.state).toBe("covered");
    expect(cellWith({ state: "ungated" })?.state).toBe("no-bar");
    expect(cellWith({ state: "planned" })?.state).toBe("gap");
    expect(cellWith({ state: "gap" })?.state).toBe("gap");
    expect(cellWith({ state: "infeasible" })?.state).toBe("impossible");
  });

  it("gets the limits of an impossible cell from the missing traits of the square", () => {
    expect(cellWith(undefined)?.limits).toEqual([]);
    expect(cellWith({ state: "infeasible", missing: ["clock"] })?.limits).toEqual(LAYER_LIMITS.E1.filter((each) => each.trait === "clock"));
    expect(cellWith({ state: "infeasible", missing: ["kernel", "power"] })?.limits.map((each) => each.trait)).toEqual(["kernel", "power", "power"]);
  });
});
