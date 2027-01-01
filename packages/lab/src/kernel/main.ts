// The command of the kernel lab. It starts one world for each round, operates each case in the round, and writes the
// records, the score and the gate. The host cases have their own worlds (host-world.ts), and they operate at the same time.
// The file `hosts.ndjson` has the lines of the agent of each host case, and replay.ts reads them with no container.
// The command needs Docker, so only CI starts it (the workflow `lab-kernel.yml`).
//
//   node packages/lab/src/kernel/main.ts --rounds 5 --out lab-kernel-out [--bars bars.json] [--no-hosts]
//
// The option `--no-hosts` starts no host case. It is for a machine whose kernel does not have the module of the false radios.
// The gate then reads no bar of a class that only the host cases have. With no option `--bars`, 5 rounds of such a run have the
// bars of the guest, `bars/guest.json`.
//
// The exit code is 0 when each run gave a read and each gate passed, 1 when a gate failed, and 2 for a run with no read.

import { appendFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { imageOf } from "@mark1russell7/harness";
import { STANDARD_CATALOG, labGate, type LabBars, type LabGate } from "@mark1russell7/netdiag";
import { authority, type Validity } from "@netdiag/fixtures";
import { labActionGate, labActions, labActionsMarkdown } from "../actions.ts";
import { gateLines, labReport, reportMarkdown } from "../report.ts";
import { runRounds, type CaseRun } from "../run.ts";
import { KERNEL_CASES, KERNEL_OPEN_ACTIONS } from "./cases.ts";
import { barsFile, barsOfCases, hostSignGate } from "./host-gate.ts";
import { HOST_CASES, HOST_OPEN_ACTIONS } from "./hosts.ts";
import { runHosts } from "./host-world.ts";
import type { HostVisit } from "./replay.ts";
import { kernelTrust, labImage, startKernelRound } from "./world.ts";

const HALF_YEAR_MS = 183 * 86_400_000;

const { values } = parseArgs({
  options: {
    rounds: { type: "string", default: "5" },
    out: { type: "string", default: "lab-kernel-out" },
    bars: { type: "string" },
    "no-hosts": { type: "boolean", default: false },
  },
});

const rounds = Number(values.rounds);
const hosts = !values["no-hosts"];
const cases = [...KERNEL_CASES, ...(hosts ? HOST_CASES : [])];
const openActions = [...KERNEL_OPEN_ACTIONS, ...(hosts ? HOST_OPEN_ACTIONS : [])];
const trust = await kernelTrust(await authority("netdiag kernel lab root"));
const year: Validity = { notBefore: new Date(Date.now() - HALF_YEAR_MS), notAfter: new Date(Date.now() + HALF_YEAR_MS) };
const yearTrust = await kernelTrust(await authority("netdiag kernel lab root of one year", undefined, year), year);

const show = (run: CaseRun): void => {
  const line = run.status === "read" ? `${run.record.truth} -> ${run.record.predicted}` : `no read: ${run.reason}`;
  process.stdout.write(`round ${run.round} ${run.case}: ${line}\n`);
};
// The two groups of worlds use one image. The first build of it here keeps the two from a build at the same time.
await imageOf(labImage());
const visits: HostVisit[] = [];
const [kernelRuns, hostRuns] = await Promise.all([
  runRounds(KERNEL_CASES, rounds, () => startKernelRound(trust), STANDARD_CATALOG, show),
  !hosts ? [] : runHosts(rounds, { day: trust, year: yearTrust }, STANDARD_CATALOG, show, (visit) => visits.push(visit)),
]);
const runs = [...kernelRuns, ...hostRuns];
const report = labReport(STANDARD_CATALOG, runs, rounds, cases.length);

const file = barsFile(values.bars, rounds, hosts);
const allBars = file === undefined ? undefined : (JSON.parse(await readFile(file, "utf8")) as LabBars);
// A complete run gives each bar to the gate, so a bar with no case stays an error.
const bars = allBars === undefined || hosts ? allBars : barsOfCases(allBars, cases);
let gate: LabGate | undefined;
if (bars !== undefined && report.score !== undefined) {
  const checked = labGate(report.score, bars);
  if (checked.tag === "err") throw new Error(`The bars have problems: ${checked.error.join(" ")}`);
  gate = checked.value;
}
const signs = bars === undefined ? undefined : hostSignGate(STANDARD_CATALOG.version, runs, bars);
if (signs?.tag === "err") throw new Error(`The bars have problems: ${signs.error.join(" ")}`);
const signGate = signs?.value;
const actions = labActions(cases, runs);
const actionGate = labActionGate(actions, bars, openActions);

await mkdir(values.out, { recursive: true });
await writeFile(join(values.out, "runs.ndjson"), runs.map((run) => JSON.stringify(run)).join("\n") + "\n");
await writeFile(join(values.out, "hosts.ndjson"), visits.map((visit) => JSON.stringify(visit)).join("\n") + "\n");
await writeFile(join(values.out, "records.ndjson"), report.records.map((record) => JSON.stringify(record)).join("\n") + "\n");
await writeFile(
  join(values.out, "score.json"),
  JSON.stringify({ score: report.score, problems: report.problems, noReads: report.noReads.length }, null, 2) + "\n",
);
if (gate !== undefined) await writeFile(join(values.out, "gate.json"), JSON.stringify(gate, null, 2) + "\n");
if (signGate !== undefined) await writeFile(join(values.out, "sign-gate.json"), JSON.stringify(signGate, null, 2) + "\n");
await writeFile(join(values.out, "actions.json"), JSON.stringify({ gate: actionGate, actions }, null, 2) + "\n");
const signLines = signGate === undefined ? [] : ["## The host classes with the sign of their own probe", "", ...gateLines(signGate, "Host class", "Reads")];
const markdown = `${reportMarkdown(report, gate, { title: "The kernel lab" })}\n${signLines.join("\n")}\n${labActionsMarkdown(actions, actionGate, openActions)}`;
await writeFile(join(values.out, "summary.md"), markdown);
if (process.env["GITHUB_STEP_SUMMARY"] !== undefined) appendFileSync(process.env["GITHUB_STEP_SUMMARY"], markdown);
process.stdout.write(`\n${markdown}`);

// The Docker client of the harness can keep handles open after the last world stops. Thus the command ends itself.
process.exit(report.noReads.length > 0 || report.problems.length > 0 || report.score === undefined ? 2 : (gate !== undefined && !gate.pass) || (signGate !== undefined && !signGate.pass) || !actionGate.pass ? 1 : 0);
