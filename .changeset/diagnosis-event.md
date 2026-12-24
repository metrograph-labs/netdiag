---
"@mark1russell7/netdiag": patch
"@mark1russell7/netdiag-cli": patch
---

Each check of the command line sends one event `netdiag.diagnosis` in the span of the run. It has the id, the kind, the layer and the probability of the most probable cause, and the id and the gain of the next probe. It names no host. The new entry `@mark1russell7/netdiag/names` has the layers and the names of the telemetry, and it imports no `node:` module, so a page can use it. The resource of the telemetry of the command line no longer has the arguments of the command, because the target is one of them.
