import { actionCost, chooseByCost, ruleOf, temper, type ActionChoice, type ActionKind, type ActionPolicy, type ActionRule } from "./actions.ts";
import { causeVariants, tallies, type Catalog, type Diagnosis } from "./model.ts";
import { tableOf, type Candidate, type RowVariant } from "./next.ts";
import { STANDARD_POLICY } from "./standard-policy.ts";

/** The value of one probe for the choice of the action. */
export interface ProbeValue {
  readonly candidate: Candidate;
  /**
   * The expected cost of the action that the policy chooses after the probe. It is not more than the cost of the action
   * before the probe.
   */
  readonly after: number;
  /** The cost of the probe itself: `candidate.cost` multiplied by the price. */
  readonly price: number;
  /** The cost that the probe saves: the cost of the best action before it, minus `after`, minus `price`. */
  readonly net: number;
}

/** The next step of a service: start a probe, or do an action. */
export type Step =
  | { readonly kind: "probe"; readonly probe: ProbeValue; readonly choice: ActionChoice; readonly probes: readonly ProbeValue[] }
  | { readonly kind: "act"; readonly choice: ActionChoice; readonly probes: readonly ProbeValue[] };

/** The options of `chooseStep`. */
export interface StepOptions {
  /**
   * The price of one unit of `Candidate.cost`, in the unit of `ActionCosts`. For example, a price of 0.02 with the costs in
   * seconds makes 50 seconds of probes as bad as one useless action.
   */
  readonly price: number;
  /** The policy of the action. The default is `STANDARD_POLICY`. */
  readonly policy?: ActionPolicy | undefined;
}

/** Two costs that differ by less than this number are equal in the choice of `chooseStep`. */
const COST_RESOLUTION = 1e-9;

/**
 * This function chooses between a probe and an action, by the least expected cost.
 *
 * - The belief is the probability of each variant after the calibration map of the policy. The outcome of a probe changes
 *   it by the rule of Bayes, with the model of `diagnose`. Thus a probe with no cost is not worse than no probe.
 * - The cost of a probe is its own price, plus the expected cost of the best action after its outcome.
 * - The function gives a probe only when it saves more than its price. Else it gives the action of `chooseAction`.
 * - The function looks one probe ahead. Two probes that help only together do not pay for themselves here.
 *
 * A probe that tells two causes with the same action apart has a gain in `rankProbes`, but it has no value here. The
 * field `probes` has each candidate, from the largest saving. The function throws a `RangeError` for a price
 * below 0, or for a price that is not finite.
 */
export function chooseStep(catalog: Catalog, diagnosis: Diagnosis, rules: readonly ActionRule[], candidates: readonly Candidate[], options: StepOptions): Step {
  if (!Number.isFinite(options.price) || options.price < 0) throw new RangeError(`The price of a probe is ${options.price}. It must be a number of 0 or more.`);
  const policy = options.policy ?? STANDARD_POLICY;
  const known = diagnosis.causes.flatMap((cause) => causeVariants(cause).flatMap(({ probability, ...variant }) => (probability > 0 ? [{ cause: cause.id, ...variant, probability }] : [])));
  const ruled = temper(
    known.map((each) => ({ rule: ruleOf(rules, each.cause, each.reach, each.degree), probability: each.probability })),
    policy.calibration,
  );
  const choice = chooseByCost(catalog, ruled, policy.costs);
  // Each variant of one rule has the same costs, so the table needs one row for each rule.
  const groups = new Map<ActionRule, { mass: number; variants: RowVariant[] }>();
  ruled.forEach(({ rule, probability }, index) => {
    const { probability: _, ...variant } = known[index] as (typeof known)[number];
    const group = groups.get(rule) ?? { mass: 0, variants: [] };
    group.mass += probability;
    group.variants.push({ ...variant, weight: probability });
    groups.set(rule, group);
  });
  const rows = [...groups.values()].map((group) => group.variants);
  const kinds: ActionKind[] = [...new Set<ActionKind>(["none", ...[...groups.keys()].map((rule) => rule.action.kind)])];
  const costs = kinds.map((kind) => [...groups.keys()].map((rule) => actionCost(catalog, rule, kind, policy.costs)));
  const earlier = tallies(diagnosis.used);
  const probes = candidates.map((candidate, order) => {
    // A column of the table has the joint probability of each rule and one outcome. The best action of the outcome has
    // the least sum of these probabilities multiplied by its costs.
    const table = tableOf(catalog, rows, candidate.observes, earlier);
    const least = new Float64Array(table[0]?.length ?? 0).fill(Number.POSITIVE_INFINITY);
    for (const cost of costs) {
      const sums = new Float64Array(least.length);
      table.forEach((row, at) => {
        const each = cost[at] ?? 0;
        for (let outcome = 0; outcome < sums.length; outcome += 1) sums[outcome] = (sums[outcome] ?? 0) + (row[outcome] ?? 0) * each;
      });
      for (let outcome = 0; outcome < sums.length; outcome += 1) least[outcome] = Math.min(least[outcome] ?? 0, sums[outcome] ?? 0);
    }
    const after = least.reduce((sum, each) => sum + each, 0);
    const price = options.price * (candidate.cost ?? 0);
    return { value: { candidate, after, price, net: choice.cost - after - price }, order };
  });
  const level = (net: number): number => Math.round(net / COST_RESOLUTION);
  const sorted = probes.sort((a, b) => level(b.value.net) - level(a.value.net) || a.value.price - b.value.price || a.order - b.order).map(({ value }) => value);
  const [best] = sorted;
  return best !== undefined && level(best.net) > 0 ? { kind: "probe", probe: best, choice, probes: sorted } : { kind: "act", choice, probes: sorted };
}
