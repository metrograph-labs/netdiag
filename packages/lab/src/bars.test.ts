import { readFileSync } from "node:fs";
import { STANDARD_CATALOG, diagnose, labBars, labGate, labRecordOf, scoreLab, type LabRecord, type LabScore } from "@mark1russell7/netdiag";
import { describe, expect, it } from "vitest";
import { barsMarkdown, recordedRecalls, recordedRun, runScore, type RecordedRuns } from "./bars.ts";
import { LOOPBACK_CASES } from "./cases.ts";
import { KERNEL_CASES } from "./kernel/cases.ts";
import { hostClasses } from "./kernel/host-gate.ts";
import { HOST_CASES } from "./kernel/hosts.ts";
import { BARS_FOLDER, readBars } from "./worlds.ts";

/** The record of a case that the evidence of a refused connect diagnoses. */
function record(caseId: string, truth: string): LabRecord {
  const diagnosis = diagnose(STANDARD_CATALOG, [{ feature: "tcp.connect", value: "refused", primary: true }]);
  const result = labRecordOf(STANDARD_CATALOG, caseId, truth, diagnosis);
  if (result.tag !== "ok") throw new Error(result.error);
  return result.value;
}

function score(records: readonly LabRecord[]): LabScore {
  const result = scoreLab(STANDARD_CATALOG, records);
  if (result.tag !== "ok") throw new Error(result.error.join(" "));
  return result.value;
}

const predicted = record("p", "none").predicted;
const SCORE = score([record("a", predicted), record("b", predicted), record("c", "none")]);

describe("runScore", () => {
  it("gives the score of a run with a read in each case", () => {
    expect(runScore("run-1", { score: SCORE, problems: [], noReads: 0 })).toEqual({ tag: "ok", value: SCORE });
  });

  it("refuses a run with a case with no read, with problems, or with no score", () => {
    expect(runScore("run-1", { score: SCORE, problems: [], noReads: 2 })).toEqual({ tag: "err", error: "The run run-1 has 2 cases with no read." });
    expect(runScore("run-2", { score: SCORE, problems: ["A record has no catalog."] })).toMatchObject({ tag: "err", error: expect.stringContaining("A record has no catalog.") });
    expect(runScore("run-3", { problems: [], noReads: 0 })).toEqual({ tag: "err", error: "The run run-3 has no score." });
  });
});

describe("barsMarkdown", () => {
  it("gives one row for each bar, with the lower end of each run", () => {
    const scores = Array.from({ length: 5 }, () => SCORE);
    const bars = labBars(scores);
    expect(bars.tag).toBe("ok");
    if (bars.tag !== "ok") return;
    const names = scores.map((_, i) => `run-${i + 1}`);
    const markdown = barsMarkdown(names, scores, bars.value);
    const rows = markdown.split("\n").filter((line) => line.startsWith("| `"));
    expect(rows).toHaveLength(Object.keys(bars.value).length);
    const low = SCORE.classes.find((each) => each.label === predicted)?.recallInterval.low ?? Number.NaN;
    expect(rows).toContain(`| \`${predicted}\` | ${(bars.value[predicted] ?? Number.NaN).toFixed(3)} | ${Array(5).fill(low.toFixed(3)).join(" | ")} |`);
    expect(markdown).toContain("| Hypothesis | Bar | 1 | 2 | 3 | 4 | 5 |");
    expect(markdown).toContain("\n1. `run-1`\n2. `run-2`\n");
  });
});

describe("the bars of the loopback lab", () => {
  const file = JSON.parse(readFileSync(new URL("loopback.runs.json", BARS_FOLDER), "utf8")) as RecordedRuns;

  it("are the result of labBars on the recorded runs", () => {
    expect(labBars(recordedRecalls(file))).toEqual({ tag: "ok", value: readBars("loopback") });
  });

  it("count 5 of the 10 hits of resolver.down with an alike cause, and no other alike cause", () => {
    for (const run of file.runs) {
      const alike = Object.entries(run.classes).flatMap(([label, reads]) => (reads.alike === undefined ? [] : [[label, reads.alike, reads.hits]]));
      expect(alike, run.run).toEqual([["resolver.down", 5, 10]]);
    }
  });

  it("give no bars from runs of two catalogs", () => {
    const [first, ...rest] = file.runs;
    expect(labBars(recordedRecalls({ runs: [{ ...first!, catalog: "another" }, ...rest] })).tag).toBe("err");
  });

  // A class with a new case has no recorded reads. The coverage then shows the case with no bar, until a dispatch gives its runs.
  it("come from different runs, with 5 reads of each case of a class", () => {
    const cases: Record<string, number> = {};
    for (const each of LOOPBACK_CASES) cases[each.truth] = (cases[each.truth] ?? 0) + 5;
    for (const run of file.runs) {
      expect(cases, run.run).toMatchObject(Object.fromEntries(Object.entries(run.classes).map(([label, reads]) => [label, reads.cases])));
      expect(run.commit).toMatch(/^[0-9a-f]{40}$/);
    }
    expect(new Set(file.runs.map((run) => run.run)).size).toBe(file.runs.length);
  });

  it("fall when one run loses a read of a class", () => {
    const [first, ...rest] = file.runs;
    const worse = { runs: [{ ...first!, classes: { ...first!.classes, "proxy.error": { cases: 5, hits: 4 } } }, ...rest] };
    const bars = labBars(recordedRecalls(worse));
    expect(bars.tag === "ok" ? bars.value["proxy.error"] : undefined).toBeLessThan(readBars("loopback")["proxy.error"]!);
  });
});

describe("the bars of the kernel lab", () => {
  const file = JSON.parse(readFileSync(new URL("kernel.runs.json", BARS_FOLDER), "utf8")) as RecordedRuns;
  const cases = [...KERNEL_CASES, ...HOST_CASES];

  it("are the result of labBars on the recorded runs", () => {
    expect(labBars(recordedRecalls(file))).toEqual({ tag: "ok", value: readBars("kernel") });
  });

  it("hold each class of the kernel cases and of the host cases", () => {
    expect(Object.keys(readBars("kernel")).sort()).toEqual([...new Set(cases.map((each) => each.truth))].sort());
    for (const label of hostClasses()) expect(readBars("kernel")[label], label).toBeGreaterThan(0.5);
  });

  it("come from five different runs or more, with 5 rounds of each class", () => {
    expect(new Set(file.runs.map((run) => run.run)).size).toBe(file.runs.length);
    expect(file.runs.length).toBeGreaterThanOrEqual(5);
    for (const run of file.runs) {
      expect(run.commit).toMatch(/^[0-9a-f]{40}$/);
      for (const [label, reads] of Object.entries(run.classes)) expect(reads.cases, `${run.run} ${label}`).toBeGreaterThanOrEqual(label === "none" ? 10 : 5 * cases.filter((each) => each.truth === label).length);
    }
  });

  it("are not over the lower end of a class with a hit in each read, and fall when one run loses a read", () => {
    for (const run of recordedRecalls(file)) for (const each of run.classes) expect(readBars("kernel")[each.label], each.label).toBeLessThanOrEqual(each.recallInterval.low);
    const [first, ...rest] = file.runs;
    for (const label of hostClasses()) {
      const { cases: reads, hits } = first!.classes[label]!;
      const worse = { runs: [{ ...first!, classes: { ...first!.classes, [label]: { cases: reads, hits: hits - 1 } } }, ...rest] };
      const bars = labBars(recordedRecalls(worse));
      expect(bars.tag === "ok" ? bars.value[label] : undefined, label).toBeLessThan(readBars("kernel")[label]!);
    }
  });
});

describe("the bars of the kernel lab in the guest of a VM", () => {
  const file = JSON.parse(readFileSync(new URL("guest.runs.json", BARS_FOLDER), "utf8")) as RecordedRuns;

  it("are the result of labBars on the recorded runs, with a bar for each class of the kernel cases", () => {
    expect(labBars(recordedRecalls(file))).toEqual({ tag: "ok", value: readBars("guest") });
    expect(Object.keys(readBars("guest")).sort()).toEqual([...new Set(KERNEL_CASES.map((each) => each.truth))].sort());
  });

  it("come from five different runs or more, each with the kernel of the guest and 5 reads of each case", () => {
    expect(new Set(file.runs.map((run) => run.run)).size).toBe(file.runs.length);
    expect(file.runs.length).toBeGreaterThanOrEqual(5);
    for (const run of file.runs) {
      expect(run.commit).toMatch(/^[0-9a-f]{40}$/);
      // The kernel of a runner has the word azure in its release. The guest has the pinned kernel of the lab.
      expect(run.guest, run.run).toMatch(/^\d+\.\d+\.\d+$/);
      for (const [label, reads] of Object.entries(run.classes)) expect(reads.cases, `${run.run} ${label}`).toBe(5 * KERNEL_CASES.filter((each) => each.truth === label).length);
    }
  });

  it("fall when one run loses a read", () => {
    const [first, ...rest] = file.runs;
    const worse = { runs: [{ ...first!, classes: { ...first!.classes, "path.mtu": { cases: 5, hits: 4 } } }, ...rest] };
    const bars = labBars(recordedRecalls(worse));
    expect(bars.tag === "ok" ? bars.value["path.mtu"] : undefined).toBeLessThan(readBars("guest")["path.mtu"]!);
    // The gate of the job passes each recorded run, and it fails a run that loses one read.
    const passes = (runs: RecordedRuns): boolean[] => recordedRecalls(runs).map((each) => { const gate = labGate(each, readBars("guest")); return gate.tag === "ok" && gate.value.pass; });
    expect(passes(file)).toEqual(file.runs.map(() => true));
    expect(passes(worse)).toEqual([false, ...rest.map(() => true)]);
  });
});

describe("recordedRun", () => {
  const COMMIT = "0859f07381eb4c728eaf0909fc9d913ab7be3ef5";
  const log = (reads: readonly string[], hits = 2): string =>
    [
      ...reads.map((read, at) => `Loopback lab (1)\tRun the lab\t2026-12-29T16:53:31.90Z round ${String(at)} ${read}`),
      "Catalog 16. Accuracy 100% (2 of 2), 95% interval 34% to 100%. Brier score 0.130.",
      "| Hypothesis | Cases | Hits | Recall | 95% interval | Precision |",
      "| --- | ---: | ---: | ---: | --- | ---: |",
      `| \`resolver.down\` | 2 | ${String(hits)} | 100% | 34% to 100% | 100% |`,
      "### Hits of causes with the same facts",
      "- `resolver.down/silent#0`: `resolver.down` got `gateway.down`. The causes have the same facts.",
      "### The gate: pass",
      "| `resolver.down` | 24% | 34% | 2 | pass |",
      `  COMMIT: ${COMMIT}`,
    ].join("\n");
  const SILENT = "resolver.down/silent: resolver.down -> gateway.down";
  const ABSENT = "resolver.down/absent: resolver.down -> resolver.down";

  it("reads the commit, the catalog and the counts of each class", () => {
    expect(recordedRun("7", log([SILENT, ABSENT]))).toEqual({ tag: "ok", value: { run: "7", commit: COMMIT, catalog: "16", classes: { "resolver.down": { cases: 2, hits: 2, alike: 1 } } } });
  });

  it("reads the commit of the kernel lab from the name of its outputs", () => {
    const kernel = log([SILENT, ABSENT]).replace(`  COMMIT: ${COMMIT}`, `Kernel lab (1)\tUpload\t2026-12-30T07:42:26.69Z   name: lab-kernel-${COMMIT}-1`);
    expect(recordedRun("7", kernel)).toMatchObject({ tag: "ok", value: { commit: COMMIT, classes: { "resolver.down": { cases: 2, hits: 2 } } } });
    expect(recordedRun("7", kernel.replace("lab-kernel", "lab-where")).tag).toBe("err");
  });

  it("reads a run in a guest with the kernel of the guest, and refuses a guest that did not end with the exit code 0", () => {
    const guest = (end: string): string => log([SILENT, ABSENT]).replace(`  COMMIT: ${COMMIT}`, `${end}\n  name: lab-e4-${COMMIT}-1`);
    expect(recordedRun("7", guest("run: exit, status 0, kernel 6.18.60"))).toMatchObject({ tag: "ok", value: { commit: COMMIT, guest: "6.18.60" } });
    expect(recordedRun("7", guest("run: exit, status 0, kernel 6.18.60").replace(`${COMMIT}-1`, `${COMMIT}-loopback-1`))).toMatchObject({ tag: "ok", value: { guest: "6.18.60" } });
    for (const end of ["run: exit, status 1, kernel 6.18.60", "run: limit, status 0, kernel 6.18.60", ""]) {
      expect(recordedRun("7", guest(end)), end).toEqual({ tag: "err", error: "The log of the run 7 does not show a guest that ended with the exit code 0." });
    }
  });

  it("refuses a log with a lost read, with a miss, or with no table", () => {
    expect(recordedRun("7", log([SILENT])).tag).toBe("err");
    expect(recordedRun("7", log([SILENT, "resolver.down/absent: resolver.down -> filter.drop"], 1)).tag).toBe("err");
    expect(recordedRun("7", "round 0 none: none -> none")).toEqual({ tag: "err", error: "The log of the run 7 has no commit, no catalog or no table of the classes." });
  });
});
