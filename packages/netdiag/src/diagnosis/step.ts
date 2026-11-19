import { actionCost, chooseByCost, ruleOf, temper, type ActionChoice, type ActionKind, type ActionPolicy, type ActionRule, type RuledVariant } from "./actions.ts";
import { causeVariants, tallies, type Catalog, type Diagnosis } from "./model.ts";
import { addVariantRow, columnsOf, type Candidate } from "./next.ts";
import { STANDARD_POLICY } from "./standard-policy.ts";

/** A probe that `chooseStep` can start, with its price. */
export interface PricedProbe extends Candidate {
  /**
   * The price of the probe in the unit of `ActionCosts`: the cost of its time and of its load. It must be a finite
   * number of 0 or more. The caller sets it, because only the caller knows the time and the load of a probe.
   */
  readonly price: number;
}

/** A probe with the expected cost of the action after its outcomes. */
export interface ProbeValue {
  readonly probe: PricedProbe;
  /** The expected cost of the best action after the outcomes of the probe, without the price of the probe. */
  readonly after: number;
  /** The value of the information of the probe: the expected cost of the action before the probe, less `after`. */
  readonly value: number;
}

/** The next step of a diagnosis: its action, and the probe to start before the action, if a probe pays for itself. */
export interface StepChoice {
  /** The action of `chooseAction` for the diagnosis, before a probe. */
  readonly action: ActionChoice;
  /** The probe to start next, or `undefined` when no probe pays for itself. Then the caller takes `action`. */
  readonly probe: PricedProbe | undefined;
  /** Each probe with its value, from the largest value less its price. */
  readonly probes: readonly ProbeValue[];
}

/**
 * A value that passes a price by less than this number does not pay for the probe. The unit is the unit of
 * `ActionCosts`. The number is only for the errors of floating point.
 */
export const VALUE_RESOLUTION = 1e-9;

/** One variant of a cause of a diagnosis, with its rule and its probability before the calibration map. */
interface RawVariant {
  readonly cause: string;
  readonly variant: ReturnType<typeof causeVariants>[number];
  readonly rule: ActionRule;
}

/**
 * This function chooses the next step of a diagnosis: a probe, or the action. A probe is an action of the same
 * choice, with a price for its time and its load.
 *
 * - The action before a probe is the action of `chooseAction`, with its expected cost.
 * - After each outcome of a probe, the caller takes the action of `chooseAction` for the diagnosis after the outcome.
 *   The model of the outcomes is the model of `diagnose`, with the repeats of `rankProbes`.
 * - One belief prices the action before the probe and each action after an outcome. The belief is the probabilities of
 *   the variants before the probe, after the calibration map, with the likelihoods of the catalog.
 * - A calibration map is not linear. Thus the mean of the map after each outcome is not the map before the probe. A
 *   second belief after each outcome adds a value that no information gives.
 * - The value of a probe is the expected cost before the probe, less the expected cost after its outcomes. A probe that
 *   tells nothing has the value 0. A probe whose outcomes change the action to a worse action has a value under 0.
 * - The function chooses the probe with the largest value less its price, when this number is over `VALUE_RESOLUTION`.
 *   A tie goes to the lower price, then to the earlier probe.
 *
 * The choice looks one probe ahead. A probe that has value only together with a second probe does not pay for itself.
 * The caller starts the chosen probe, adds its evidence, and chooses again, until no probe pays for itself.
 */
export function chooseStep(catalog: Catalog, diagnosis: Diagnosis, rules: readonly ActionRule[], probes: readonly PricedProbe[], policy: ActionPolicy = STANDARD_POLICY): StepChoice {
  for (const probe of probes) {
    if (!(Number.isFinite(probe.price) && probe.price >= 0)) throw new RangeError(`The price of the probe ${probe.id} is ${probe.price}. It must be a finite number of 0 or more.`);
  }
  const raw: RawVariant[] = [];
  for (const cause of diagnosis.causes) for (const variant of causeVariants(cause)) {
    if (variant.probability > 0) raw.push({ cause: cause.id, variant, rule: ruleOf(rules, cause.id, variant.reach, variant.degree) });
  }
  const choose = (probabilities: readonly number[]): ActionChoice =>
    chooseByCost(catalog, temper(raw.map(({ rule }, index): RuledVariant => ({ rule, probability: probabilities[index] ?? 0 })), policy.calibration), policy.costs);
  const prior = raw.map(({ variant }) => variant.probability);
  const action = choose(prior);
  // The belief: the probability of each variant before the probe, after the calibration map. `temper` keeps the order of the variants.
  const belief = temper(raw.map(({ rule }, index): RuledVariant => ({ rule, probability: prior[index] as number })), policy.calibration).map(({ probability }) => probability);
  const costs = new Map<ActionKind, number[]>();
  const costOf = (kind: ActionKind): number[] => {
    const known = costs.get(kind);
    if (known !== undefined) return known;
    const made = raw.map(({ rule }) => actionCost(catalog, rule, kind, policy.costs));
    costs.set(kind, made);
    return made;
  };
  const earlier = tallies(diagnosis.used);
  const values = probes.map((probe, order): { value: ProbeValue; order: number } => {
    if (probe.observes.length === 0) return { value: { probe, after: action.cost, value: 0 }, order };
    const { columns, joint } = columnsOf(catalog, probe.observes, earlier);
    // The likelihood of each joint value of the features of the probe, for each variant.
    const rows = raw.map(({ cause, variant }) => {
      const row = new Array<number>(joint).fill(0);
      addVariantRow(catalog, columns, cause, variant, 1, row);
      return row;
    });
    let after = 0;
    const posterior = new Array<number>(raw.length);
    for (let outcome = 0; outcome < joint; outcome++) {
      let p = 0;
      for (let v = 0; v < raw.length; v++) {
        const weighted = (prior[v] as number) * ((rows[v] as number[])[outcome] as number);
        posterior[v] = weighted;
        p += weighted;
      }
      if (p <= 0) continue;
      for (let v = 0; v < raw.length; v++) posterior[v] = (posterior[v] as number) / p;
      // The action after the outcome, priced with the belief: the sum over the variants of belief × likelihood × cost.
      const cost = costOf(choose(posterior).action.kind);
      for (let v = 0; v < raw.length; v++) after += (belief[v] as number) * ((rows[v] as number[])[outcome] as number) * (cost[v] as number);
    }
    return { value: { probe, after, value: action.cost - after }, order };
  });
  const level = (each: ProbeValue): number => Math.round((each.value - each.probe.price) / VALUE_RESOLUTION);
  const sorted = values.sort((a, b) => level(b.value) - level(a.value) || a.value.probe.price - b.value.probe.price || a.order - b.order).map(({ value }) => value);
  const [best] = sorted;
  const probe = best !== undefined && best.value - best.probe.price > VALUE_RESOLUTION ? best.probe : undefined;
  return { action, probe, probes: sorted };
}
