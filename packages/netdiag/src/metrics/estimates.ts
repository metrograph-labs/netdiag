import { addressFamily, type AddressFamily } from "../address/index.ts";
import { isFactOf, type Fact } from "../fact.ts";
import { ICMP_ECHO, PATH_CAPTURE, type PathCapture } from "../kinds.ts";
import { echoMetrics } from "./loss.ts";
import { bandwidthOf } from "./pairs.ts";
import { ackSamples, rtoOf } from "./rto.ts";

// The estimates of a fact, as one list of values with names and units. The names are the names of the metrics of
// `recordEstimates`, with the base units of the semantic conventions of OpenTelemetry: seconds, a ratio and bits per second.

/** The names of the metrics of the estimates. */
export type EstimateName = "netdiag.delay" | "netdiag.jitter" | "netdiag.delay.variation" | "netdiag.loss" | "netdiag.rto" | "netdiag.bandwidth";

/** The metrics of the estimators: the unit and the text of each one. */
export const ESTIMATE_METRICS: Readonly<Record<EstimateName, { readonly unit: string; readonly description: string }>> = {
  "netdiag.delay": { unit: "s", description: "The median of the round-trip times of one probe." },
  "netdiag.jitter": { unit: "s", description: "The interarrival jitter of RFC 3550." },
  "netdiag.delay.variation": { unit: "s", description: "The quantile 0.99 of the packet delay variation of RFC 5481." },
  "netdiag.loss": { unit: "1", description: "The share of the lost packets of the round trip, from 0 to 1." },
  "netdiag.rto": { unit: "s", description: "The retransmission timeout of RFC 6298." },
  "netdiag.bandwidth": { unit: "bit/s", description: "The capacity of the narrowest link, from packet pairs." },
};

/** One estimate of a fact. It has no address and no name of a host. */
export interface Estimate {
  readonly name: EstimateName;
  /** The value in the unit of `ESTIMATE_METRICS`. */
  readonly value: number;
  /** The number of samples: replies, packets, ACKs or packet pairs. */
  readonly samples: number;
  /** The interval of the value at 95 %. Only the loss and the bandwidth have it. */
  readonly low?: number | undefined;
  readonly high?: number | undefined;
  /** The id of the probe of the fact, for example `icmp.ping`. */
  readonly probe: string;
  /** The family of the address of the fact. */
  readonly family?: AddressFamily | undefined;
}

type Value = Pick<Estimate, "name" | "value" | "samples" | "low" | "high">;

const seconds = (ms: number): number => ms / 1000;

function captureValues(capture: PathCapture): Value[] {
  const values: Value[] = [];
  const rto = rtoOf(ackSamples(capture));
  if (rto !== undefined) values.push({ name: "netdiag.rto", value: seconds(rto.rtoMs), samples: rto.samples });
  const bandwidth = bandwidthOf(capture);
  if (bandwidth !== undefined) values.push({ name: "netdiag.bandwidth", value: bandwidth.bitsPerSecond, samples: bandwidth.pairs, low: bandwidth.low, high: bandwidth.high });
  return values;
}

/**
 * This function gives the estimates of a fact.
 *
 * - An `icmp.echo` fact gives the loss. With a reply, it also gives the delay and its variation, and with 2 replies the jitter.
 * - A `path.capture` fact gives the RTO and the bandwidth, when the capture has their samples.
 * - A fact of a different kind gives no estimate.
 */
export function estimatesOf(fact: Fact): readonly Estimate[] {
  const echo = isFactOf(ICMP_ECHO, fact) ? fact.value : undefined;
  const capture = isFactOf(PATH_CAPTURE, fact) ? fact.value : undefined;
  const values: Value[] = capture === undefined ? [] : captureValues(capture);
  if (echo !== undefined) {
    const { loss, delay } = echoMetrics(echo);
    if (loss !== undefined) values.push({ name: "netdiag.loss", value: loss.ratio, samples: loss.sent, low: loss.low, high: loss.high });
    if (delay !== undefined) {
      values.push({ name: "netdiag.delay", value: seconds(delay.medianMs), samples: delay.samples });
      values.push({ name: "netdiag.delay.variation", value: seconds(delay.pdvMs), samples: delay.samples });
      if (delay.jitterMs !== undefined) values.push({ name: "netdiag.jitter", value: seconds(delay.jitterMs), samples: delay.samples });
    }
  }
  const address = echo?.address ?? capture?.address;
  const family = address === undefined ? undefined : addressFamily(address);
  return values.map((each) => ({ ...each, probe: fact.source.probe, ...(family === undefined ? {} : { family }) }));
}
