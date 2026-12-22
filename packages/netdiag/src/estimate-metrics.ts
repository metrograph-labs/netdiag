import { metrics, type Attributes, type Gauge } from "@opentelemetry/api";
import type { Fact } from "./fact.ts";
import { ESTIMATE_METRICS, estimatesOf, type Estimate, type EstimateName } from "./metrics/estimates.ts";
import type { VisitRole } from "./visit-types.ts";

// The estimates of a visit as metrics of OpenTelemetry. The library uses the API only, as the spans of the runner do. The
// program chooses the SDK, and with no SDK a gauge records nothing.

/** The name of the meter of the estimates. */
export const ESTIMATE_METER = "@mark1russell7/netdiag";

/**
 * This function gives the attributes of an estimate: the probe, the role of the host and the family of the address. No
 * attribute names a host, because a target can be the name of a private host. Thus each metric also has few series.
 */
export function estimateAttributes(estimate: Estimate, role?: VisitRole): Attributes {
  return {
    "netdiag.probe.id": estimate.probe,
    ...(role === undefined ? {} : { "netdiag.role": role }),
    ...(estimate.family === undefined ? {} : { "network.type": estimate.family }),
  };
}

/**
 * This function records each estimate of a fact in the gauge of its name, and gives the estimates. The meter comes from
 * the global provider at each record, so a provider that the program registers later also gets the values.
 */
export function recordEstimates(fact: Fact, role?: VisitRole): readonly Estimate[] {
  const estimates = estimatesOf(fact);
  if (estimates.length === 0) return estimates;
  const meter = metrics.getMeter(ESTIMATE_METER);
  const gaugeOf = (name: EstimateName): Gauge => meter.createGauge(name, ESTIMATE_METRICS[name]);
  for (const estimate of estimates) gaugeOf(estimate.name).record(estimate.value, estimateAttributes(estimate, role));
  return estimates;
}
