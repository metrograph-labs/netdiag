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
    cause: 0.25,
    variant: 1,
    scale: {
      none: { slope: 0.347, bias: -1.543 },
      retry: { slope: 1.1, bias: -0.327 },
      "back-off": { slope: 0.986, bias: 0.178 },
      "change-path": { slope: 5.434, bias: 3.619 },
      "change-copy": { slope: 1.431, bias: 0.664 },
      "wait-network": { slope: 1.185, bias: -0.6 },
      stop: { slope: 1.166, bias: -1.992 },
    },
  },
  costs: { none: 1, useless: 1, needless: 1, harmful: 8 },
};
