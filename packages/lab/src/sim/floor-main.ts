// The command of the detection floor of a path loss (refer to `floor.ts`). It makes the sweep and prints the floors.
//
//   pnpm --filter @netdiag/lab floor [--write]
//
// With --write, the command writes `bars/loss-floor.json`. Without it, the exit code is 1 when the file is not the same.

import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { FLOOR_CELLS, FLOOR_FILE, floorRow, floorSummary, floorText, type FloorRow } from "./floor.ts";

const { values } = parseArgs({ options: { write: { type: "boolean", default: false } } });
const rows: FloorRow[] = [];
for (const cell of FLOOR_CELLS) rows.push(await floorRow(cell));
process.stdout.write(floorSummary(rows));
const text = floorText(rows);
if (values.write) await writeFile(FLOOR_FILE, text);
else if ((await readFile(FLOOR_FILE, "utf8").catch(() => "")) !== text) {
  process.stderr.write("The file bars/loss-floor.json does not have the values of the sweep. Start the command with --write, and tell the reason in the PR.\n");
  process.exit(1);
}
