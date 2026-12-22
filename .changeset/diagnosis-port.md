---
"@mark1russell7/netdiag": patch
---

The function `diagnosisPort` fills the diagnosis port of `@mark1russell7/service/diagnosis`. A service that has a failure asks for its cause and gets one recovery action, inside the budget of the service. `recovered` tells when a wait on the network can end. The option `admit` of `visitTarget` holds the budget of a visit.
