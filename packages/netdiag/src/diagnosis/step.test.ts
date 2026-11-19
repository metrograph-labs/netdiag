import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  NO_CALIBRATION,
  STANDARD_ACTIONS,
  STANDARD_CATALOG,
  STANDARD_POLICY,
  VALUE_RESOLUTION,
  actionCost,
  causeVariants,
  chooseAction,
  chooseStep,
  diagnose,
  predictive,
  ruleOf,
  temper,
  type ActionPolicy,
  type Evidence,
  type Observable,
  type PricedProbe,
} from "./index.ts";

const catalog = STANDARD_CATALOG;
const rules = STANDARD_ACTIONS;
const raw: ActionPolicy = { calibration: NO_CALIBRATION, costs: STANDARD_POLICY.costs };

const seen = (feature: string, value: string, primary = true): Evidence => ({ feature, value, primary });
const probe = (id: string, observes: readonly Observable[], price = 0): PricedProbe => ({ id, observes, price });
const ping: Observable = { feature: "path.loss", primary: true };
const gateway: Observable = { feature: "gateway.loss", primary: true };
const reference: Observable = { feature: "path.loss", primary: false };

/** Evidence of a loss on the path, with a degree between a small loss and a medium loss. */
const border = [seen("path.loss", "high"), seen("gateway.loss", "high")];

/**
 * This function gives the expected cost after the outcomes of a probe with no calibration map, by the chain rule: the
 * predictive of the first feature, then the diagnosis with that outcome, then the next feature.
 */
function chainAfter(evidence: readonly Evidence[], observes: readonly Observable[]): number {
  const diagnosis = diagnose(catalog, evidence);
  const [first, ...rest] = observes;
  if (first === undefined) return chooseAction(catalog, diagnosis, rules, raw).cost;
  const dist = predictive(catalog, diagnosis, first.feature, first.primary);
  return Object.entries(dist).reduce((sum, [value, p]) => (p > 0 ? sum + p * chainAfter([...evidence, seen(first.feature, value, first.primary)], rest) : sum), 0);
}

describe("chooseStep", () => {
  it("gives the expected cost after the outcomes of diagnose and chooseAction, with no calibration map", () => {
    const cases: readonly (readonly [readonly Evidence[], readonly Observable[]])[] = [
      [border, [ping]],
      [border, [reference]],
      [border, [ping, ping]],
      [border, [ping, gateway]],
      [[seen("path.loss", "high")], [reference, gateway]],
      [[], [ping]],
    ];
    for (const [evidence, observes] of cases) {
      const step = chooseStep(catalog, diagnose(catalog, evidence), rules, [probe("p", observes)], raw);
      const [value] = step.probes;
      const after = chainAfter(evidence, observes);
      expect(value?.after).toBeCloseTo(after, 10);
      expect(value?.value).toBeCloseTo(step.action.cost - after, 10);
      expect(step.action.cost).toBeCloseTo(chooseAction(catalog, diagnose(catalog, evidence), rules, raw).cost, 12);
    }
  });

  it("prices the action after each outcome with the probabilities now, after the calibration map", () => {
    const diagnosis = diagnose(catalog, border);
    const variants = diagnosis.causes.flatMap((cause) => causeVariants(cause).filter((variant) => variant.probability > 0).map((variant) => ({ cause: cause.id, variant, rule: ruleOf(rules, cause.id, variant.reach, variant.degree) })));
    const belief = temper(variants.map(({ rule, variant }) => ({ rule, probability: variant.probability })), STANDARD_POLICY.calibration);
    // The reference host has no earlier observation, so the likelihood of each value is the likelihood of the catalog.
    const values = catalog.features.get(reference.feature)?.values ?? [];
    const after = values.reduce((sum, value) => {
      const kind = chooseAction(catalog, diagnose(catalog, [...border, seen(reference.feature, value, false)]), rules).action.kind;
      return (
        sum +
        variants.reduce((part, { cause, variant, rule }, index) => part + (belief[index]?.probability ?? 0) * catalog.likelihood(cause, reference.feature, value, false, variant.reach, variant.degree) * actionCost(catalog, rule, kind, STANDARD_POLICY.costs), 0)
      );
    }, 0);
    const step = chooseStep(catalog, diagnosis, rules, [probe("reference", [reference])]);
    expect(step.probes[0]?.after).toBeCloseTo(after, 10);
    expect(step.action).toEqual(chooseAction(catalog, diagnosis, rules));
  });

  it("gives the value 0 to a probe that observes nothing, and chooses no probe at the price 0", () => {
    const diagnosis = diagnose(catalog, border);
    const step = chooseStep(catalog, diagnosis, rules, [probe("nothing", [])]);
    expect(step.probes).toEqual([{ probe: probe("nothing", []), after: step.action.cost, value: 0 }]);
    expect(step.probe).toBeUndefined();
  });

  it("gives a value of 0 or more to each probe with no calibration map", () => {
    const items = fc.constantFrom(
      seen("path.loss", "none"),
      seen("path.loss", "high"),
      seen("path.loss", "most"),
      seen("gateway.loss", "high"),
      seen("gateway.loss", "none"),
      seen("path.loss", "high", false),
      seen("icmp.reply", "none"),
    );
    fc.assert(
      fc.property(fc.array(items, { maxLength: 3 }), (evidence) => {
        const step = chooseStep(catalog, diagnose(catalog, evidence), rules, [probe("ping", [ping]), probe("gateway", [gateway]), probe("both", [ping, reference])], raw);
        for (const each of step.probes) expect(each.value).toBeGreaterThanOrEqual(-1e-12);
      }),
      { numRuns: 40 },
    );
  });

  it("chooses the probe with the largest value less its price, and only a probe that pays for itself", () => {
    const diagnosis = diagnose(catalog, border);
    const free = [probe("ping", [ping]), probe("gateway", [gateway]), probe("reference", [reference])];
    const values = new Map(chooseStep(catalog, diagnosis, rules, free).probes.map((each) => [each.probe.id, each.value]));
    const valueOf = (id: string): number => values.get(id) ?? Number.NaN;
    expect(valueOf("reference")).toBeGreaterThan(valueOf("gateway"));
    expect(valueOf("gateway")).toBeGreaterThan(0.01);
    // The reference host costs more than its value, thus the probe of the gateway is the best probe.
    const priced = [probe("reference", [reference], valueOf("reference") + 0.01), probe("gateway", [gateway], 0.001), probe("ping", [ping], 0)];
    const step = chooseStep(catalog, diagnosis, rules, priced);
    expect(step.probe?.id).toBe(valueOf("gateway") - 0.001 > valueOf("ping") ? "gateway" : "ping");
    expect(step.probes.map((each) => each.probe.id).at(-1)).toBe("reference");
    // No probe pays for itself.
    const dear = free.map((each) => ({ ...each, price: Math.max(0, valueOf(each.id)) + 0.01 }));
    expect(chooseStep(catalog, diagnosis, rules, dear).probe).toBeUndefined();
    // A value that passes the price only by a rounding error does not pay.
    const even = free.map((each) => ({ ...each, price: Math.max(0, valueOf(each.id) - VALUE_RESOLUTION / 2) }));
    expect(chooseStep(catalog, diagnosis, rules, even).probe).toBeUndefined();
  });

  it("puts the lower price first when two probes have the same value less price, then the earlier probe", () => {
    const diagnosis = diagnose(catalog, border);
    const value = chooseStep(catalog, diagnosis, rules, [probe("a", [gateway])]).probes[0]?.value ?? Number.NaN;
    // The probe "x" has a price equal to its value, and the probe "y" observes nothing at the price 0. Each has the net value 0.
    expect(chooseStep(catalog, diagnosis, rules, [probe("x", [gateway], value), probe("y", [], 0)]).probes.map((each) => each.probe.id)).toEqual(["y", "x"]);
    const step = chooseStep(catalog, diagnosis, rules, [probe("a", [gateway], 0.002), probe("b", [gateway], 0.002), probe("c", [gateway], 0.001)]);
    expect(step.probes.map((each) => each.probe.id)).toEqual(["c", "a", "b"]);
    expect(step.probes.map((each) => each.value)).toEqual([value, value, value]);
  });

  it("refuses a price under 0 or a price that is not finite", () => {
    const diagnosis = diagnose(catalog, border);
    for (const price of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => chooseStep(catalog, diagnosis, rules, [probe("bad", [ping], price)])).toThrow(RangeError);
    }
  });
});
