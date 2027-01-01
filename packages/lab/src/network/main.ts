// The command of the network lab. It opens one network for each round on the layer E2 or E3, operates each case in
// the round, and writes the records, the score and the gate. The files, the log and the exit codes are those of the kernel
// lab, so `record-main.ts` reads the log of its job. The command needs Docker, and the layer E3 also needs containerlab
// and sudo. Thus only CI starts it.
//
//   node packages/lab/src/network/main.ts --layer E3 --rounds 5 --out lab-network-out [--bars packages/lab/bars/network-e3.json]
//
// The exit code is 0 when each run gave a read and each gate passed, 1 when a gate failed, and 2 for a run with no read.

import { appendFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { STANDARD_CATALOG, labGate, type LabBars, type LabGate } from "@mark1russell7/netdiag";
import { authority } from "@netdiag/fixtures";
import { labActionGate, labActions, labActionsMarkdown } from "../actions.ts";
import { KERNEL_OPEN_ACTIONS } from "../kernel/cases.ts";
import { labReport, reportMarkdown } from "../report.ts";
import { runRounds, type CaseRun } from "../run.ts";
import { NETWORK_CASES, NETWORK_LAYERS } from "./cases.ts";
import { networkImage, networkTrust, startNetworkRound, withLayer } from "./world.ts";

const { values } = parseArgs({
  options: {
    layer: { type: "string" },
    rounds: { type: "string", default: "5" },
    out: { type: "string", default: "lab-network-out" },
    bars: { type: "string" },
  },
});
const layer = NETWORK_LAYERS.find((each) => each === values.layer);
if (layer === undefined) throw new RangeError(`The option --layer is ${NETWORK_LAYERS.join(" or ")}, not "${values.layer ?? ""}".`);
const rounds = Number(values.rounds);
if (!Number.isInteger(rounds) || rounds < 1) throw new RangeError(`The option --rounds is not an integer of 1 or more: "${values.rounds}".`);

const show = (run: CaseRun): void => {
  const line = run.status === "read" ? `${run.record.truth} -> ${run.record.predicted}` : `no read: ${run.reason}`;
  process.stdout.write(`round ${run.round} ${run.case}: ${line}\n`);
};

const bars = values.bars === undefined ? undefined : (JSON.parse(await readFile(values.bars, "utf8")) as LabBars);
const trust = await networkTrust(await authority("netdiag network lab root"));
const tag = await networkImage();
const commit = process.env["GITHUB_SHA"] ?? "local";
const runs = await withLayer(layer, (open) => runRounds(NETWORK_CASES, rounds, () => startNetworkRound(open, trust, tag, commit), STANDARD_CATALOG, show));
const report = labReport(STANDARD_CATALOG, runs, rounds, NETWORK_CASES.length);

let gate: LabGate | undefined;
if (bars !== undefined && report.score !== undefined) {
  const checked = labGate(report.score, bars);
  if (checked.tag === "err") throw new Error(`The bars have problems: ${checked.error.join(" ")}`);
  gate = checked.value;
}
const actions = labActions(NETWORK_CASES, runs);
const actionGate = labActionGate(actions, bars, KERNEL_OPEN_ACTIONS);

const lines = (items: readonly unknown[]): string => items.map((item) => JSON.stringify(item)).join("\n") + "\n";
await mkdir(values.out, { recursive: true });
await writeFile(join(values.out, "runs.ndjson"), lines(runs));
await writeFile(join(values.out, "records.ndjson"), lines(report.records));
await writeFile(join(values.out, "score.json"), JSON.stringify({ score: report.score, problems: report.problems, noReads: report.noReads.length }, null, 2) + "\n");
if (gate !== undefined) await writeFile(join(values.out, "gate.json"), JSON.stringify(gate, null, 2) + "\n");
await writeFile(join(values.out, "actions.json"), JSON.stringify({ gate: actionGate, actions }, null, 2) + "\n");
const markdown = `${reportMarkdown(report, gate, { title: `The network lab on ${layer}` })}\n${labActionsMarkdown(actions, actionGate, KERNEL_OPEN_ACTIONS)}`;
await writeFile(join(values.out, "summary.md"), markdown);
if (process.env["GITHUB_STEP_SUMMARY"] !== undefined) appendFileSync(process.env["GITHUB_STEP_SUMMARY"], markdown);
process.stdout.write(`\n${markdown}`);

// The Docker client of the harness can keep handles open after the last network closes. Thus the command ends itself.
process.exit(report.noReads.length > 0 || report.problems.length > 0 || report.score === undefined ? 2 : (gate !== undefined && !gate.pass) || !actionGate.pass ? 1 : 0);
