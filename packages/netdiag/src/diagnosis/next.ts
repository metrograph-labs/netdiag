import { informationGain } from "@mark1russell7/rigor-statistics";
import { causeVariants, repeatedLikelihood, repeatKey, tallies, type Catalog, type Cause, type CauseVariant, type Diagnosis, type Tally } from "./model.ts";

/** One feature that a probe observes, of the primary target or of a reference host. */
export interface Observable {
  readonly feature: string;
  readonly primary: boolean;
}

/** A probe that the diagnosis can start next, with the features that its facts give. */
export interface Candidate {
  /** The id of the candidate, for example the id of the probe and its target. */
  readonly id: string;
  /** The features that the facts of the probe give. */
  readonly observes: readonly Observable[];
  /** The cost of the probe, for example its time in seconds. When two gains are equal, the lower cost comes first. The default is 0. */
  readonly cost?: number | undefined;
}

/** A candidate with its expected information gain. */
export interface ProbeChoice {
  readonly candidate: Candidate;
  /** The expected information gain over the causes, in bits. */
  readonly gain: number;
}

/** The options of `rankProbes`. */
export interface RankOptions {
  /**
   * The number of the most probable causes that the gain tells apart. The other causes count as one group. The default
   * is all of the causes.
   */
  readonly top?: number | undefined;
}

/**
 * The largest number of joint values of the features of one candidate.
 *
 * - The likelihood table of a candidate has one row of this length for each group of causes. With 22 groups, the
 *   table has 1.4 million numbers, or 11.5 MB.
 * - The largest probe of a visit is one HTTPS request. Its 9 features have 32,400 joint values in `STANDARD_CATALOG`.
 */
export const MAX_JOINT_VALUES = 65536;

/** Two gains that differ by less than this number of bits are equal in the order of `rankProbes`. */
export const GAIN_RESOLUTION = 1e-9;

/** This function gives the groups of causes: each of the top causes alone, then one group of the other causes. */
function groupsOf(causes: readonly Cause[], top: number | undefined): readonly (readonly Cause[])[] {
  const size = top ?? causes.length;
  if (!Number.isInteger(size) || size < 1) throw new RangeError(`The option top is ${size}. It must be a whole number of 1 or more.`);
  if (size >= causes.length - 1) return causes.map((cause) => [cause]);
  return [...causes.slice(0, size).map((cause) => [cause]), causes.slice(size)];
}

/** One variant of a cause in a row of a likelihood table, with its weight in the row. */
export interface RowVariant extends Omit<CauseVariant, "probability"> {
  readonly cause: string;
  readonly weight: number;
}

/**
 * This function gives the row of each group of causes. The weight of a variant is its share of the probability of the
 * group. A group with a probability of 0 adds nothing to the gain, so its row is the mean of the rows of its variants.
 */
function rowsOf(groups: readonly (readonly Cause[])[]): readonly (readonly RowVariant[])[] {
  return groups.map((group) => {
    const mass = group.reduce((sum, cause) => sum + cause.probability, 0);
    return group.flatMap((cause) => {
      const variants = causeVariants(cause);
      return variants.map(({ probability, ...variant }) => ({ cause: cause.id, ...variant, weight: mass > 0 ? probability / mass : 1 / (group.length * variants.length) }));
    });
  });
}

/**
 * This function gives the likelihood table of the features of a candidate. The table has one row for each list of
 * variants, and one column for each joint value of the features. The model is the model of `diagnose`.
 *
 * - For a variant of a cause, the probability of a joint value is the product of the probabilities of its values. A feature with a
 *   concentration depends on the earlier observations of its feature and role: in the evidence, and earlier in the joint value.
 * - The first feature is the most significant digit of the index of a column, and the last feature is the least
 *   significant digit.
 * - The function adds one feature at a time. Thus it computes each product of a prefix one time for each variant.
 * - The probabilities of a value depend only on the count of the earlier columns with the same value. Thus the function
 *   computes them one time for each count, before the products.
 */
export function tableOf(catalog: Catalog, rows: readonly (readonly RowVariant[])[], observes: readonly Observable[], earlier: ReadonlyMap<string, Tally>): number[][] {
  const columns = observes.map((item, index) => {
    const feature = catalog.features.get(item.feature);
    if (feature === undefined) throw new RangeError(`The catalog has no feature ${item.feature}.`);
    const key = repeatKey(item);
    // The earlier columns of the same feature and role. Their values change the probabilities of this column.
    const before = observes.slice(0, index).flatMap((other, at) => (repeatKey(other) === key ? [at] : []));
    return { ...item, known: feature, values: feature.values, tally: earlier.get(key), before };
  });
  const joint = columns.reduce((count, column) => count * column.values.length, 1);
  if (joint > MAX_JOINT_VALUES) throw new RangeError(`The features of a candidate have ${joint} joint values. The limit is ${MAX_JOINT_VALUES}.`);
  // The index of a prefix has one digit for each earlier column. A stride is the place value of such a digit.
  const strides = columns.map((_, depth) => columns.slice(0, depth).map((_, at) => columns.slice(at + 1, depth).reduce((count, column) => count * column.values.length, 1)));
  const sameBefore = (before: readonly number[], index: number, value: number, depth: number): number =>
    before.filter((at) => Math.floor(index / (strides[depth]?.[at] ?? 1)) % (columns[at]?.values.length ?? 1) === value).length;
  return rows.map((variants) => {
    const row = new Array<number>(joint).fill(0);
    for (const variant of variants) {
      if (variant.weight <= 0) continue;
      // The probability of each value of each feature for the variant, for each count of the earlier columns with that value.
      const likelihoods = columns.map((column) =>
        column.values.map((value) => {
          const base = catalog.likelihood(variant.cause, column.feature, value, column.primary, variant.reach, variant.degree);
          const same = column.tally?.values.get(value) ?? 0;
          const total = (column.tally?.total ?? 0) + column.before.length;
          return Array.from({ length: column.before.length + 1 }, (_, count) => repeatedLikelihood(column.known, base, same + count, total));
        }),
      );
      // The probability of each joint value of the columns until now. Each column multiplies the length by its count of values.
      let level = Float64Array.of(variant.weight);
      columns.forEach((column, depth) => {
        const values = likelihoods[depth] ?? [];
        const size = values.length;
        const next = new Float64Array(level.length * size);
        for (let value = 0; value < size; value += 1) {
          const first = values[value]?.[0] ?? 0;
          for (let index = 0; index < level.length; index += 1) {
            const q = column.before.length === 0 ? first : (values[value]?.[sameBefore(column.before, index, value, depth)] ?? 0);
            next[index * size + value] = (level[index] ?? 0) * q;
          }
        }
        level = next;
      });
      for (let index = 0; index < joint; index += 1) row[index] = (row[index] ?? 0) + (level[index] ?? 0);
    }
    return row;
  });
}

/**
 * This function gives the candidates from the largest expected information gain over the causes of a diagnosis. The
 * first candidate is the next probe.
 *
 * - The gain is the mutual information of the causes and the features of the candidate, in bits.
 * - The model of the gain is the model of `diagnose`. A repeat of a feature with a concentration depends on the earlier
 *   observations of its feature and role. Thus a repeat that is nearly a copy adds nearly nothing.
 * - A candidate that names a feature and role two times observes it two times.
 * - With the option `top`, the gain tells apart only the most probable causes.
 * - When two gains are equal, the lower cost comes first, then the order of the candidates.
 */
export function rankProbes(catalog: Catalog, diagnosis: Diagnosis, candidates: readonly Candidate[], options: RankOptions = {}): ProbeChoice[] {
  const groups = groupsOf(diagnosis.causes, options.top);
  const prior = groups.map((group) => group.reduce((sum, cause) => sum + cause.probability, 0));
  const rows = rowsOf(groups);
  const earlier = tallies(diagnosis.used);
  const choices = candidates.map((candidate, order) => {
    const gain = candidate.observes.length === 0 ? 0 : informationGain(prior, tableOf(catalog, rows, candidate.observes, earlier));
    return { choice: { candidate, gain }, order };
  });
  const level = (gain: number): number => Math.round(gain / GAIN_RESOLUTION);
  return choices
    .sort((a, b) => level(b.choice.gain) - level(a.choice.gain) || (a.choice.candidate.cost ?? 0) - (b.choice.candidate.cost ?? 0) || a.order - b.order)
    .map(({ choice }) => choice);
}
