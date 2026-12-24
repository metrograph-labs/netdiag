/**
 * The entry `@mark1russell7/netdiag/names` has the names that netdiag writes in its telemetry, and the layers in their order.
 *
 * A page that reads the spans and the events of netdiag imports this entry. It imports no `node:` module and no other
 * package, so a browser can load it at a small cost.
 *
 * @packageDocumentation
 */
export { LAYERS, isLayer, layerRank, type Layer } from "./layer.ts";

/** The prefix of the name of the span of each run of a probe. The id of the probe comes after it, for example `probe tcp.connect`. */
export const PROBE_SPAN = "probe";

/** The names of the attributes of the span of a probe. No attribute has a value of a fact or the name of a host. */
export const PROBE_ATTRIBUTES = {
  /** The id of the probe, for example `tcp.connect`. */
  id: "netdiag.probe.id",
  /** The version of the probe. */
  version: "netdiag.probe.version",
  /** The layer of the probe: a name of `LAYERS`. */
  layer: "netdiag.probe.layer",
  /** The mode of the probe: `active` or `passive`. */
  mode: "netdiag.probe.mode",
  /** The outside tool of the probe. A probe with no tool does not have it. */
  tool: "netdiag.probe.tool",
  /** The status of the outcome: `done`, `refused`, `unavailable`, `failed` or `aborted`. */
  status: "netdiag.probe.status",
  /** The stage of a failure: `probe`, `run` or `parse`. Only a probe with the status `failed` has it. */
  stage: "netdiag.probe.stage",
  /** The count of the facts. Only a probe with the status `done` has it. */
  factCount: "netdiag.fact.count",
  /** The kinds of the facts, each one time, in the order of their names. Only a probe with the status `done` has them. */
  factKinds: "netdiag.fact.kinds",
} as const;

/** The name of the event of the diagnosis of one check. The event is a log record in the span of the run. */
export const DIAGNOSIS_EVENT = "netdiag.diagnosis";

/**
 * The names of the attributes of the event `DIAGNOSIS_EVENT`. The attributes have ids, a layer and numbers only. The event
 * has no summary of a cause and no instruction of a next step, because each one can name a private host.
 */
export const DIAGNOSIS_ATTRIBUTES = {
  /** The id of the most probable cause in the catalog. */
  cause: "netdiag.cause.id",
  /** The kind of that cause: `none`, `fault` or `unknown`. */
  kind: "netdiag.cause.kind",
  /** The layer where the fault starts: a name of `LAYERS`. Only a fault has it. */
  layer: "netdiag.cause.layer",
  /** The probability of that cause, from 0 to 1. */
  probability: "netdiag.cause.probability",
  /** The id of the probe of the next step, for example `gateway.ping`. It is absent when no probe can tell more. */
  next: "netdiag.next.id",
  /** The expected information gain of the next step, in bits. It is absent when no probe can tell more. */
  gain: "netdiag.next.gain",
} as const;
