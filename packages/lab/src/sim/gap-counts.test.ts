import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runCommand } from "@procedures/shell/command";
import { describe, expect, it, onTestFinished } from "vitest";
import { fault, NO_FAULT } from "../grammar.ts";
import { GAP_COUNTS_PATH, gapCountsText, gapCountSummary, gapRaiseProblems, gapSizeProblems, loweredCounts, readGapBase, type GapCount } from "./gap-counts.ts";
import { SIM_GAPS } from "./gaps.ts";
import type { SimOutcome } from "./report.ts";

const GAP = "none/private-root";
const count = (cases: number, reason = "The first count."): GapCount => ({ id: GAP, cases, reason });

/** This function gives outcomes with a number of cases of the gap. */
function outcomesOf(cases: number): readonly SimOutcome[] {
  const labCase = { id: "test", truth: NO_FAULT, term: fault("tls/wrong", { place: "server", kind: "private" }), history: "unknown" };
  return Array.from({ length: cases }, () => ({ case: labCase }) as unknown as SimOutcome);
}

describe("the counts of the known gaps", () => {
  it("give a problem when a gap has more cases than its count, or no count", () => {
    expect(gapSizeProblems(outcomesOf(2), [count(2)])).toEqual([]);
    expect(gapSizeProblems(outcomesOf(2), [count(1)])).toEqual([`The gap ${GAP} has 2 cases of the gate seeds, over its count 1. The size of a gap can only fall.`]);
    expect(gapSizeProblems(outcomesOf(2), [])).toEqual([`The gap ${GAP} is new, with 2 cases. First add its count to ${GAP_COUNTS_PATH} in a pull request of its own, with the reason.`]);
    expect(gapSizeProblems(outcomesOf(2), undefined)).toEqual([`The gate has no counts of the gaps, thus it cannot read the size of the gap ${GAP} (2 cases).`]);
    expect(gapSizeProblems([], undefined)).toEqual([]);
  });

  it("do not let a branch raise a count and use it in the same change", () => {
    const base = [count(27)];
    const raise = [count(40, "The rotated histories add cases.")];
    // The branch raises the count and also changes the world: the raise is a problem, and the base count holds the outcomes.
    expect(gapRaiseProblems(base, raise, [GAP_COUNTS_PATH, "packages/lab/src/sim/cases.ts"])).toHaveLength(1);
    expect(gapSizeProblems(outcomesOf(40), base)).toHaveLength(1);
    // The raise alone, with its reason, is a change of its own.
    expect(gapRaiseProblems(base, raise, [GAP_COUNTS_PATH])).toEqual([]);
    expect(gapRaiseProblems(base, [count(40)], [GAP_COUNTS_PATH])).toEqual([`The count of the gap ${GAP} goes from 27 to 40. Write its reason in the field "reason".`]);
    // A new gap is a raise from no count.
    expect(gapRaiseProblems([], raise, [GAP_COUNTS_PATH, "a.ts"])[0]).toContain("goes from no count to 40");
    // A lower count can go with each change.
    expect(gapRaiseProblems(base, [count(20)], ["a.ts", GAP_COUNTS_PATH])).toEqual([]);
  });

  it("only go down with a run", () => {
    expect(loweredCounts(outcomesOf(3), [count(5)])).toEqual([count(3)]);
    expect(loweredCounts(outcomesOf(8), [count(5)])).toEqual([count(5)]);
    expect(loweredCounts(outcomesOf(8), [{ ...count(5), id: "removed" }])).toEqual([]);
    expect(loweredCounts(outcomesOf(8), [])).toEqual([]);
  });

  it("come from the commit of the base, and not from the files of the branch", async () => {
    const folder = mkdtempSync(join(tmpdir(), "netdiag-gap-counts-"));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const git = (...args: string[]): void => void execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.test", "-c", "commit.gpgsign=false", ...args], { cwd: folder, stdio: "pipe" });
    const save = (path: string, text: string): void => {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), text);
    };
    git("init", "-q");
    save("a.txt", "1");
    git("add", ".");
    git("commit", "-qm", "no counts");
    save(GAP_COUNTS_PATH, gapCountsText([count(27)]));
    git("add", ".");
    git("commit", "-qm", "the base");
    save(GAP_COUNTS_PATH, gapCountsText([count(40, "more")]));
    save("a.txt", "2");
    git("add", ".");
    git("commit", "-qm", "the branch");
    expect(await readGapBase("HEAD^1", folder, runCommand)).toEqual({ counts: [count(27)], changed: ["a.txt", GAP_COUNTS_PATH] });
    expect((await readGapBase("HEAD~2", folder, runCommand)).counts).toBeUndefined();
    await expect(readGapBase("no-such-ref", folder, runCommand)).rejects.toThrow("cannot read the base no-such-ref");
    await expect(readGapBase("--output=x", folder, runCommand)).rejects.toThrow("is not a commit");
  });

  it("show the cases, the count of the base and the count of the branch", () => {
    const text = gapCountSummary(outcomesOf(3), [count(40, "more")], { counts: [count(27)], changed: [] });
    expect(text).toContain(`| ${GAP} | 3 | 27 | 40 | more |`);
    expect(SIM_GAPS.map((gap) => gap.id)).toContain(GAP);
  });
});
