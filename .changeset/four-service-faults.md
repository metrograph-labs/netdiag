---
"@mark1russell7/netdiag": patch
"@mark1russell7/netdiag-cli": patch
---

netdiag finds four more faults of one service. `zone.unreachable` tells that no name server of the zone of a name answers. `server.stall` tells that the server accepts a connection and its program reads nothing. `server.limit` tells that the server limits the count of the requests (status 429). `http.redirect-loop` tells that a URL redirects to itself. The new feature `http.answer` reads the last two, and an HTTP response has the new optional field `setsCookie`. Each of the four faults has a recovery action.

A TCP connect with no TLS answer now has two causes: `path.mtu` and `server.stall`. An MTU search or a reference host with the same failure tells them apart. Without them, the two causes tie, and before the change `path.mtu` was first.

`STANDARD_POLICY` and `STANDARD_CONCENTRATIONS` have the values of a new fit with the four faults. The cost of a needless action goes from 3 to 2. `rankProbes` and `chooseStep` compute the joint values of a probe in less time. `diagnose` keeps the likelihoods of the catalog, so it takes less than half of the time. The types of the API change only by optional fields.
