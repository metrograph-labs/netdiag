---
"@mark1russell7/netdiag": patch
---

The new function `chooseStep` chooses between one more probe and the recovery action, by the least expected cost. A probe has its own price, and it saves the cost of a wrong action. The function gives the action when no probe saves more than its price. `rankProbes` operates as before.
