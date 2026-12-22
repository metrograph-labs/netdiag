---
"@mark1russell7/netdiag": patch
"@mark1russell7/netdiag-cli": patch
---

The policy of the recovery actions has a calibration map with a scale for each kind of action. `kindProbabilities` applies the slope and the bias of each kind to the log of its probability, after the two temperatures. The simulated world fits the scales on seeds that its gate does not read. Before, two bins of the stated confidence did not pass their calibration test. Now each bin passes, and the calibration error falls from 0.0075 to 0.0038. A calibration with no `scale` operates as before.
