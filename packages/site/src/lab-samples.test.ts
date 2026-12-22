import { readdirSync, readFileSync } from "node:fs";
import { diagnostics, type DiagnosticsOptions } from "@mark1russell7/otel-ts/log";
import { describe, expect, it } from "vitest";
import { labSamples } from "./lab-samples.ts";
import samplesJson from "./samples.json";

type Provider = NonNullable<DiagnosticsOptions["provider"]>;
type LogRecord = Parameters<ReturnType<Provider["getLogger"]>["emit"]>[0];

/** This function gives a logger that keeps its records. */
function keepingLog(): { records: LogRecord[]; log: ReturnType<typeof diagnostics> } {
  const records: LogRecord[] = [];
  const provider: Provider = { getLogger: () => ({ enabled: () => true, emit: (record: LogRecord) => void records.push(record) }) };
  return { records, log: diagnostics("@netdiag/site", { provider }) };
}

const GOOD = { key: "good", label: "A good file", json: samplesJson };
const BAD = { key: "bad", label: "A bad file", json: { format: "other" } };

describe("labSamples", () => {
  it("gives each sample of a good file, and no record", () => {
    const { records, log } = keepingLog();
    const read = labSamples([GOOD], log);
    expect(read.samples).toHaveLength(samplesJson.samples.length);
    expect(read.samples[0]!.key).toBe(`good/${samplesJson.samples[0]!.id}`);
    expect(read.problems.size).toBe(0);
    expect(records).toEqual([]);
  });

  it("gives the problems of a bad file and one error record, and keeps the samples of the other file", () => {
    const { records, log } = keepingLog();
    const read = labSamples([BAD, GOOD], log);
    expect(read.samples).toHaveLength(samplesJson.samples.length);
    expect([...read.problems.keys()]).toEqual(["bad"]);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      severityText: "ERROR",
      body: "The page cannot read the samples of the file bad.",
      attributes: { "netdiag.samples.file": "bad", "netdiag.samples.problems": 1, "exception.message": read.problems.get("bad")![0] },
    });
  });
});

describe("the source of the site", () => {
  it("has no raw call of the console", () => {
    const files = readdirSync(new URL(".", import.meta.url)).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"));
    expect(files).toContain("index.ts");
    const raw = files.filter((name) => /\bconsole\s*[.[]/.test(readFileSync(new URL(name, import.meta.url), "utf8")));
    expect(raw).toEqual([]);
  });
});
