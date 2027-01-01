import { readFileSync } from "node:fs";
import { diagnose, STANDARD_CATALOG } from "@mark1russell7/netdiag";
import { isGoodCheck } from "@mark1russell7/netdiag-cli";
import { describe, expect, it } from "vitest";
import { NO_FAULT } from "../grammar.ts";
import { evidenceOfLabel } from "../run.ts";
import { BARS_FOLDER } from "../worlds.ts";
import { SIM_CLASSES } from "./cases.ts";
import { gapSizeProblems, type GapCount } from "./gap-counts.ts";
import { gapOf } from "./gaps.ts";
import { actionRates, actionsText, barsText, binProblems, calibrationText, falseActionProblems, gapsText, historiesText, gateCalibration, limitProblems, placeHits, rotationOutcomes, rotationProblems, SIM_HARM_LIMIT, silentVisits, simRuns, type ActionLimits } from "./report.ts";

// Vitest gives each file its own worker. Thus this gate runs next to the refit of `sim.test.ts`, and not after it.

describe("the bars of the simulated world", () => {
  it("are in bars/sim.json. To change them, start pnpm --filter @netdiag/lab sim --write, and tell the reason", async () => {
    const runs = await simRuns();
    expect(runs.problems).toEqual([]);
    expect(runs.bars.tag).toBe("ok");
    if (runs.bars.tag !== "ok") return;
    expect(barsText(runs.bars.value)).toBe(readFileSync(new URL("sim.json", BARS_FOLDER), "utf8"));
    // Each known gap has its own bars, its cause and its end in bars/sim-gaps.json.
    expect(gapsText(runs)).toBe(readFileSync(new URL("sim-gaps.json", BARS_FOLDER), "utf8"));
    // A change of the world that makes the faults silent more often changes this count. Tell the reason in the PR.
    expect(silentVisits(runs.outcomes)).toBe(20);
    const labels = new Set(placeHits(runs.outcomes).map((each) => each.label));
    for (const label of SIM_CLASSES.filter((each) => each !== NO_FAULT)) expect(labels.has(label), label).toBe(true);
    // The actions with STANDARD_POLICY: the file bars/actions.json has the rates, and no class takes a harmful action too often.
    expect(actionsText(runs.outcomes)).toBe(readFileSync(new URL("actions.json", BARS_FOLDER), "utf8"));
    const rates = actionRates(runs.outcomes);
    for (const label of SIM_CLASSES) expect(rates[label]?.cases, label).toBeGreaterThan(0);
    for (const [label, rate] of Object.entries(rates)) expect(rate.harmHigh, label).toBeLessThanOrEqual(SIM_HARM_LIMIT);
    // The limits of the correct low end and of the calibration errors come from five seed sets. Change them only with --limits and a reason in the PR.
    expect(calibrationText(runs.outcomes)).toBe(readFileSync(new URL("calibration.json", BARS_FOLDER), "utf8"));
    const limits = JSON.parse(readFileSync(new URL("action-limits.json", BARS_FOLDER), "utf8")) as ActionLimits;
    expect(limitProblems(rates, gateCalibration(runs.outcomes), limits)).toEqual([]);
    // Each bin of the top label with enough cases passes its calibration test, or is a known bin with its cause and its end.
    expect(binProblems(gateCalibration(runs.outcomes))).toEqual([]);
    expect(falseActionProblems(runs.outcomes)).toEqual([]);
    // The history of the command keeps the root of a good check. Thus no check with an interception, and no case of a gap, is good.
    const good = runs.outcomes.filter((each) => each.evidence !== undefined && isGoodCheck(diagnose(STANDARD_CATALOG, each.evidence.map(evidenceOfLabel))));
    expect(good.filter((each) => each.case.truth === "tls.proxy" || gapOf(each.case) !== undefined).map((each) => each.case.id)).toEqual([]);
    expect(good.filter((each) => each.case.truth === NO_FAULT).length).toBeGreaterThan(300);
    // The histories with a new root: each one has its rates, and a history alone causes no action on a healthy case.
    const rotations = await rotationOutcomes();
    expect(rotationProblems(runs.outcomes, rotations)).toEqual([]);
    expect(historiesText(runs.outcomes, rotations)).toBe(readFileSync(new URL("histories.json", BARS_FOLDER), "utf8"));
    // The size of a gap can only fall. A wider gap fails here, also after --write.
    expect(gapSizeProblems(runs.outcomes, JSON.parse(readFileSync(new URL("gap-counts.json", BARS_FOLDER), "utf8")) as GapCount[])).toEqual([]);
  }, 180_000);
});
