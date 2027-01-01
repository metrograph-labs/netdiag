// This file is data. The command of the simulated world of the lab writes it with --write, from seeds that its gate does not use.

import type { ActionPolicy } from "./actions.ts";

/**
 * The policy of `chooseAction` for `STANDARD_CATALOG` and `STANDARD_ACTIONS`.
 *
 * - The two temperatures and the scale of each kind give the least log loss of the kind probabilities on the held-out
 *   seeds of the sim. Each pair of temperatures gets the scales that fit best at it.
 * - The harmful cost is the least cost that keeps the harm of each class at the limit or under it, on each seed set.
 * - The needless cost is the least cost that keeps the false actions on healthy targets at the limit or under it.
 */
export const STANDARD_POLICY: ActionPolicy = {
  calibration: {
    cause: 0.354,
    variant: 1,
    scale: {
      none: { slope: 0.693, bias: -1.056 },
      retry: { slope: 1.14, bias: -0.606 },
      "back-off": { slope: 1.056, bias: -0.219 },
      "change-path": { slope: 8.91, bias: 3.689 },
      "change-copy": { slope: 1.508, bias: 0.56 },
      "wait-network": { slope: 0.606, bias: -1.501 },
      stop: { slope: 1.167, bias: -0.867 },
    },
  },
  costs: { none: 1, useless: 1, needless: 2, harmful: 20 },
};
