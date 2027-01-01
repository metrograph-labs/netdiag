// The command of the recorded runs of a lab. It reads the job logs of the runs, and writes the counts of each class.
// The bars of the loopback lab, of the kernel lab and of its runs in the guest of a VM are a result of such files, and a unit test computes them again.
//
//   gh run view 52438751687 --log > logs/52438751687.log
//   node packages/lab/src/record-main.ts --out packages/lab/bars/loopback.runs.json logs/*.log
//
// A run of `lab-kernel.yml` has more than one lab job, so take the log of one job. For the guest, that is the job `e4`:
//
//   gh run view --job 163849684120 --log > logs/52923706072.log
//   node packages/lab/src/record-main.ts --out packages/lab/bars/guest.runs.json logs/*.log
//
// The name of each log is the id of its run. The exit code is 2 when a log does not have all counts.

import { readFile, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { recordedRun, type RecordedRun } from "./bars.ts";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: "string" } } });
if (values.out === undefined) throw new Error("The option --out <file> is necessary.");
const runs: RecordedRun[] = [];
const problems: string[] = [];
for (const path of positionals) {
  const run = recordedRun(basename(path, ".log"), await readFile(path, "utf8"));
  if (run.tag === "ok") runs.push(run.value);
  else problems.push(run.error);
}
if (problems.length > 0 || runs.length === 0) {
  process.stderr.write(`${problems.length > 0 ? problems.join("\n") : "The command got no log."}\n`);
  process.exit(2);
}
await writeFile(values.out, `${JSON.stringify({ runs }, null, 2)}\n`);
process.stdout.write(`The command wrote the counts of ${String(runs.length)} runs.\n`);
