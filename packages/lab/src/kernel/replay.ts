import type { Catalog } from "@mark1russell7/netdiag";
import { readVisit, type CaseRun } from "../run.ts";
import { HOST_CASES } from "./hosts.ts";
import { visitOf } from "./protocol.ts";

// The replay of the host cases. The kernel lab writes the lines of the agent of each host case to `hosts.ndjson`. The
// replay reads these lines again with no container, so a unit test can switch off one probe and look at the gate.

/** The visit of a host case, with the lines that its agent wrote. */
export interface HostVisit {
  readonly case: string;
  readonly round: number;
  readonly gateway: string;
  readonly events: readonly { readonly ev: string }[];
  /** The reason that the wait for the agent stopped, when the agent did not end. */
  readonly ended?: string | undefined;
}

/** This function gives the id of the probe of a line of the agent. A line with no fact has none. */
export function probeOfLine(line: { readonly ev: string }): string | undefined {
  const fact = (line as { readonly fact?: { readonly source?: { readonly probe?: unknown } } }).fact;
  return typeof fact?.source?.probe === "string" ? fact.source.probe : undefined;
}

/**
 * This function diagnoses the visits of the host cases again. The facts of each probe in `off` are not there, as when a
 * visit does not start that probe. A visit of a case that the lab does not have gives an error.
 */
export function replayHosts(visits: readonly HostVisit[], catalog: Catalog, off: readonly string[] = []): CaseRun[] {
  return visits.map((visit) => {
    const labCase = HOST_CASES.find((each) => each.id === visit.case);
    if (labCase === undefined) throw new Error(`The lab has no host case ${visit.case}.`);
    const events = visit.events.filter((line) => !off.includes(probeOfLine(line) ?? ""));
    return readVisit(labCase, visit.round, visitOf(events, visit.ended, visit.gateway), catalog);
  });
}
