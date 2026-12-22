import { readSamples, type CheckSample } from "@netdiag/lab/samples";
import { diagnostics, type Diagnostics } from "@mark1russell7/otel-ts/log";

// The samples of the lab for the home page. This module uses no element of the page, so a test can read it in Node.js.

/** A file of samples: its key, its name for a person and its JSON value. */
export interface SampleFile {
  readonly key: string;
  readonly label: string;
  readonly json: unknown;
}

/** A sample of a file of the lab. The key has the key of the file and the id of the case, because two files can have one id. */
export interface LabSample {
  readonly key: string;
  readonly file: string;
  readonly sample: CheckSample;
}

/** The samples of the files, and the problems of each file that the page cannot read. */
export interface LabSamples {
  readonly samples: readonly LabSample[];
  readonly problems: ReadonlyMap<string, readonly string[]>;
}

/**
 * This function reads each file of samples. A file with problems gives no sample. It gives its problems for the page and
 * one error record, with the key of the file and the count of its problems.
 */
export function labSamples(files: readonly SampleFile[], log: Diagnostics = diagnostics("@netdiag/site")): LabSamples {
  const samples: LabSample[] = [];
  const problems = new Map<string, readonly string[]>();
  for (const file of files) {
    const read = readSamples(file.json);
    if (read.tag === "err") {
      problems.set(file.key, read.error);
      log.error(`The page cannot read the samples of the file ${file.key}.`, new Error(read.error[0]), {
        "netdiag.samples.file": file.key,
        "netdiag.samples.problems": read.error.length,
      });
      continue;
    }
    samples.push(...read.value.samples.map((sample) => ({ key: `${file.key}/${sample.id}`, file: file.key, sample })));
  }
  return { samples, problems };
}
