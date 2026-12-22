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
      none: { slope: 0.375, bias: -1.374 },
      retry: { slope: 1.096, bias: -0.366 },
      "back-off": { slope: 0.985, bias: 0.14 },
      "change-path": { slope: 5.463, bias: 3.642 },
      "change-copy": { slope: 1.424, bias: 0.617 },
      "wait-network": { slope: 1.188, bias: -0.652 },
      stop: { slope: 1.158, bias: -2.008 },
    },
  },
  costs: { none: 1, useless: 1, needless: 1, harmful: 8 },
};
