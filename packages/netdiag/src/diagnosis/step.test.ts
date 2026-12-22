import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  NO_CALIBRATION,
  STANDARD_ACTIONS,
  STANDARD_CATALOG,
  STANDARD_POLICY,
  chooseAction,
  chooseStep,
  diagnose,
  predictive,
  rankProbes,
  type ActionPolicy,
  type Candidate,
  type Evidence,
  type Observable,
} from "./index.ts";

const catalog = STANDARD_CATALOG;
const plain: ActionPolicy = { ...STANDARD_POLICY, calibration: NO_CALIBRATION };
const on = (feature: string, value: string, primary = true): Evidence => ({ feature, value, primary });
const step = (evidence: readonly Evidence[], candidates: readonly Candidate[], price: number, policy?: ActionPolicy) =>
  chooseStep(catalog, diagnose(catalog, evidence), STANDARD_ACTIONS, candidates, { price, policy });

/** This function gives the expected cost of the action after a probe, one outcome at a time, from `diagnose` and `predictive`. */
function costAfter(evidence: readonly Evidence[], observes: readonly Observable[], policy: ActionPolicy): number {
  let after = 0;
  const walk = (index: number, known: readonly Evidence[], p: number): void => {
    const item = observes[index];
    if (item === undefined) {
      after += p * chooseAction(catalog, diagnose(catalog, known), STANDARD_ACTIONS, policy).cost;
      return;
    }
    for (const [value, q] of Object.entries(predictive(catalog, diagnose(catalog, known), item.feature, item.primary))) walk(index + 1, [...known, on(item.feature, value, item.primary)], p * q);
  };
  walk(0, evidence, 1);
  return after;
}

const FEATURES = ["tcp.connect", "icmp.reply", "gateway.reply", "dns.answer", "path.loss", "tls.trust"].flatMap((id) => {
  const feature = catalog.features.get(id);
  return feature === undefined ? [] : [feature];
});
const evidence = fc
  .array(
    fc.constantFrom(...FEATURES).chain((feature) => fc.record({ feature: fc.constant(feature.id), value: fc.constantFrom(...feature.values), primary: fc.boolean() })),
    { maxLength: 4 },
  );
const observes = fc.array(fc.record({ feature: fc.constantFrom(...FEATURES.map((each) => each.id)), primary: fc.boolean() }), { minLength: 1, maxLength: 2 });

describe("chooseStep", () => {
  it("gives the expected cost of the best action after each outcome, as diagnose and predictive give it", () => {
    fc.assert(
      fc.property(evidence, observes, (known, seen) => {
        const got = step(known, [{ id: "c", observes: seen }], 0, plain).probes[0];
        expect(got?.after).toBeCloseTo(costAfter(known, seen, plain), 9);
      }),
      { numRuns: 40, seed: 1222 },
    );
  });

  it("never gives a probe a cost after it that is over the cost before it, also with the calibration map", () => {
    fc.assert(
      fc.property(evidence, observes, (known, seen) => {
        const got = step(known, [{ id: "c", observes: seen }], 0);
        expect(got.choice).toEqual(chooseAction(catalog, diagnose(catalog, known), STANDARD_ACTIONS));
        expect(got.probes[0]?.after ?? Number.NaN).toBeLessThanOrEqual(got.choice.cost + 1e-12);
      }),
      { numRuns: 100, seed: 1222 },
    );
  });

  // The connect to the target times out. A ping of the gateway tells a fault of the network from a fault of this copy.
  const timeout = [on("tcp.connect", "timeout")];
  const gateway: Candidate = { id: "gateway.ping", cost: 2, observes: [{ feature: "gateway.reply", primary: false }] };
  const reference: Candidate = { id: "reference.tcp", cost: 1, observes: [{ feature: "tcp.connect", primary: false }] };

  it("starts a probe that pays for itself, and stops when the price is over the saving", () => {
    const cheap = step(timeout, [gateway, reference], 0.001);
    expect(cheap.kind).toBe("probe");
    const saving = Math.max(...step(timeout, [gateway, reference], 0).probes.map((each) => each.net));
    expect(saving).toBeGreaterThan(0.001);
    const dear = step(timeout, [gateway, reference], 2 * saving);
    expect(dear.kind).toBe("act");
    expect(dear.choice).toEqual(cheap.choice);
    for (const each of dear.probes) expect(each.net).toBeLessThan(0);
  });

  it("gives no value to a probe that does not change the action, also when it tells causes apart", () => {
    // The two causes of a refused trust give the same action, so a probe between them has a gain and no value.
    const sure = [on("tls.handshake", "cert-error"), on("tcp.connect", "connected"), on("dns.answer", "ok"), on("tls.handshake", "ok", false)];
    const probe: Candidate = { id: "http", observes: [{ feature: "http.status", primary: false }] };
    const [ranked] = rankProbes(catalog, diagnose(catalog, sure), [probe]);
    const got = step(sure, [probe], 0);
    expect(got.kind).toBe("act");
    expect(ranked?.gain).toBeGreaterThan(0);
    expect(got.probes[0]?.net).toBeCloseTo(0, 9);
  });

  it("orders the probes by their saving, and it acts with no candidate", () => {
    const { probes } = step(timeout, [gateway, reference], 0.001);
    expect(probes.map((each) => each.net)).toEqual(probes.map((each) => each.net).toSorted((a, b) => b - a));
    expect(step(timeout, [], 0.001)).toMatchObject({ kind: "act", probes: [] });
  });

  it("refuses a price that is negative or not a number", () => {
    for (const price of [-1, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => step(timeout, [gateway], price)).toThrow(RangeError);
  });
});
