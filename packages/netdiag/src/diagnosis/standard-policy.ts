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
      none: { slope: 0.58, bias: -1.628 },
      retry: { slope: 1.2, bias: -0.463 },
      "back-off": { slope: 0.977, bias: -0.184 },
      "change-path": { slope: 8.63, bias: 3.487 },
      "change-copy": { slope: 1.565, bias: 0.726 },
      "wait-network": { slope: 0.63, bias: -1.282 },
      stop: { slope: 1.197, bias: -0.657 },
    },
  },
  costs: { none: 1, useless: 1, needless: 3, harmful: 20 },
};
