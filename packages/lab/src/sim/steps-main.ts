// The command of the choice between a probe and an action (refer to `steps.ts`). It makes the sweep and prints its rows.
//
//   pnpm --filter @netdiag/lab steps [--write]
//
// With --write, the command writes `bars/steps.json`. Without it, the exit code is 1 when the file is not the same.

import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { STEP_GROUPS, STEP_PRICES, stepRow, STEPS_FILE, stepsSummary, stepsText, type StepRow } from "./steps.ts";

const { values } = parseArgs({ options: { write: { type: "boolean", default: false } } });
const rows: StepRow[] = [];
for (const group of STEP_GROUPS) for (const price of STEP_PRICES) rows.push(await stepRow(group, price));
process.stdout.write(stepsSummary(rows));
const text = stepsText(rows);
if (values.write) await writeFile(STEPS_FILE, text);
else if ((await readFile(STEPS_FILE, "utf8").catch(() => "")) !== text) {
  process.stderr.write("The file bars/steps.json does not have the values of the sweep. Start the command with --write, and tell the reason in the PR.\n");
  process.exit(1);
}
