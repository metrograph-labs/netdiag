import { ruleOf, STANDARD_ACTIONS, STANDARD_CATALOG, checkActions } from "@mark1russell7/netdiag";
import { describe, expect, it } from "vitest";
import { labActionGate, labActions, labActionsMarkdown, type LabAction } from "./actions.ts";
import { LOOPBACK_CASES } from "./cases.ts";
import { KERNEL_CASES, KERNEL_OPEN_ACTIONS } from "./kernel/cases.ts";
import type { CaseBase, CaseRun } from "./run.ts";
import { readBars } from "./worlds.ts";

const WRONG_ACTION: Pick<LabAction, "taken" | "correct" | "harmful"> = { taken: "back-off", correct: "stop", harmful: false };
const actionsOf = (truth: string, rounds: number, wrong: number, change: Partial<LabAction> = {}): LabAction[] =>
  Array.from({ length: rounds }, (_, round) => ({ case: truth, round, truth, taken: "stop", correct: "stop", harmful: false, ...(round < wrong ? { ...WRONG_ACTION, ...change } : {}) }));
const run = (id: string, evidence: readonly string[]): CaseRun => ({ status: "read", case: id, round: 0, visits: 1, record: { case: `${id}#0`, truth: id, predicted: id, probability: 1, rank: 1 } as never, evidence });

describe("the actions of the labs", () => {
  it("gives one rule to each case of the loopback lab and of the kernel lab", () => {
    expect(checkActions(STANDARD_CATALOG, STANDARD_ACTIONS)).toEqual([]);
    const cases: readonly CaseBase[] = [...LOOPBACK_CASES, ...KERNEL_CASES];
    for (const each of cases) {
      const known = STANDARD_CATALOG.hypotheses.find((h) => h.id === each.truth);
      expect(() => ruleOf(STANDARD_ACTIONS, each.truth, each.variant?.reach, each.variant?.degree), each.id).not.toThrow();
      if (each.variant?.reach !== undefined) expect(known?.reach, each.id).toContain(each.variant.reach);
      if (each.variant?.degree !== undefined) expect(known?.degree, each.id).toContain(each.variant.degree);
    }
  });

  it("takes the action of the policy from the evidence of a run, and it drops a run with no read", () => {
    const noRead: CaseRun = { status: "no-read", case: "none", round: 1, visits: 1, reason: "The world did not start.", evidence: [] };
    const runs = [run("port.closed", ["dns.answer=ok@target", "tcp.connect=refused@target", "dns.answer=ok@reference", "tcp.connect=connected@reference", "tls.handshake=ok@reference", "http.status=ok@reference"]), noRead];
    expect(labActions(LOOPBACK_CASES, runs)).toEqual([{ case: "port.closed", round: 0, truth: "port.closed", taken: "change-copy", correct: "change-copy", harmful: false }]);
  });

  it("holds the correct actions of a class at the bar of its diagnoses", () => {
    const bars = readBars("loopback");
    expect(labActionGate(actionsOf("tls.mismatch", 5, 0), bars).pass).toBe(true);
    expect(labActionGate(actionsOf("tls.mismatch", 5, 1), bars).pass).toBe(false);
    expect(labActionGate(actionsOf("proxy.error", 5, 1), bars).pass).toBe(false);
    // A class with no bar has no limit of its correct actions.
    const { "proxy.error": _, ...others } = bars;
    expect(labActionGate(actionsOf("proxy.error", 5, 5), others).pass).toBe(true);
    const open = [{ hypothesis: "tls.mismatch", reason: "The reason." }];
    const gate = labActionGate(actionsOf("tls.mismatch", 5, 1), bars, open);
    expect(gate.pass).toBe(true);
    expect(labActionsMarkdown(actionsOf("tls.mismatch", 5, 1), gate, open)).toContain("`tls.mismatch` has no bar for its actions: The reason.");
  });

  it("fails for harmful actions that the limit cannot explain, also in an open class", () => {
    const harm = { taken: "change-copy", harmful: true } as const;
    const open = [{ hypothesis: "path.loss", reason: "The reason." }];
    // One harmful action of 5 occurs by chance in 23 of 100 runs at the limit. Two occur in 2 of 100.
    expect(labActionGate(actionsOf("path.loss", 5, 1, harm), {}, open).pass).toBe(true);
    expect(labActionGate(actionsOf("path.loss", 5, 2, harm), {}, open).pass).toBe(false);
    expect(labActionsMarkdown(actionsOf("path.loss", 5, 2, harm), labActionGate(actionsOf("path.loss", 5, 2, harm)))).toContain("the action is `change-copy` (harmful)");
  });

  it("has an open class only for a class of the kernel lab with a bar", () => {
    const bars = readBars("kernel");
    for (const each of KERNEL_OPEN_ACTIONS) expect(bars[each.hypothesis], each.hypothesis).toBeGreaterThan(0);
  });
});
