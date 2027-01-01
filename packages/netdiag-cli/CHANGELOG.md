# @mark1russell7/netdiag-cli

## 0.5.36

### Patch Changes

- 0e0a5d8: netdiag finds four more faults of one service. `zone.unreachable` tells that no name server of the zone of a name answers. `server.stall` tells that the server accepts a connection and its program reads nothing. `server.limit` tells that the server limits the count of the requests (status 429). `http.redirect-loop` tells that a URL redirects to itself. The new feature `http.answer` reads the last two, and an HTTP response has the new optional field `setsCookie`. Each of the four faults has a recovery action.
  
  A TCP connect with no TLS answer now has two causes: `path.mtu` and `server.stall`. An MTU search or a reference host with the same failure tells them apart. Without them, the two causes tie, and before the change `path.mtu` was first.
  
  `STANDARD_POLICY` and `STANDARD_CONCENTRATIONS` have the values of a new fit with the four faults. The cost of a needless action goes from 3 to 2. `rankProbes` and `chooseStep` compute the joint values of a probe in less time. `diagnose` keeps the likelihoods of the catalog, so it takes less than half of the time. The types of the API change only by optional fields.
- Updated dependencies [0e0a5d8]
  - @mark1russell7/netdiag@0.14.1

## 0.5.35

### Patch Changes

- 20d7be1: The next step of a report knows the new facts of the host faults: the time of a DNS answer and the clock of the computer.
- Updated dependencies [20d7be1]
- Updated dependencies [ed13d0f]
  - @mark1russell7/netdiag@0.14.0

## 0.5.34

### Patch Changes

- Release the files that the current dependencies build. The shipped files differed from npm at the same version, and no code of the package changed (a dependency or tool update).
- Updated dependencies
  - @mark1russell7/netdiag@0.13.8

## 0.5.33

### Patch Changes

- 0865ffd: Each check of the command line sends one event `netdiag.diagnosis` in the span of the run. It has the id, the kind, the layer and the probability of the most probable cause, and the id and the gain of the next probe. It names no host. The new entry `@mark1russell7/netdiag/names` has the layers and the names of the telemetry, and it imports no `node:` module, so a page can use it. The resource of the telemetry of the command line no longer has the arguments of the command, because the target is one of them.
- Updated dependencies [0865ffd]
  - @mark1russell7/netdiag@0.13.7

## 0.5.32

### Patch Changes

- Updated dependencies [33d6e98]
  - @mark1russell7/netdiag@0.13.6

## 0.5.31

### Patch Changes

- 667b632: The policy of the recovery actions has a calibration map with a scale for each kind of action. `kindProbabilities` applies the slope and the bias of each kind to the log of its probability, after the two temperatures. The simulated world fits the scales on seeds that its gate does not read. Before, two bins of the stated confidence did not pass their calibration test. Now each bin passes, and the calibration error falls from 0.0075 to 0.0038. A calibration with no `scale` operates as before.
- 667b632: The probe `transparencyProbe` asks the public logs of Certificate Transparency for a name whose handshake has a private root. The new feature `tls.logged` tells a server with a private root from a proxy that opens the TLS. The option `logs` of `visitTarget` and the flag `--cert-logs` of `netdiag check` turn it on. Without them, no name goes to `crt.sh`.
  
  The causes `tls.cert-invalid` and `captive.portal` no longer explain a good TLS handshake. Before, a healthy site with a new private root got the action `stop`.
- 667b632: The estimators are metrics of OpenTelemetry. `estimatesOf` gives the loss, the delay, its variation, the jitter, the retransmission timeout and the bandwidth of a fact in base units. `recordEstimates` records them in gauges, and `visitTarget` calls it for each fact. The command now exports its metrics and its log records with its spans. A log record keeps the interval of each estimate, and the span of the run has the most probable cause. No metric and no record names a host.
- 667b632: `netdiag check` keeps the history of the good checks. After a check with the diagnosis `none`, it writes a keyed hash of the root of each host to the data folder of the user. The next check compares the root with that hash, so a private root that a good check saw is not a sign of an interception. The key is a file of 32 random bytes that only the user can read. The files hold no host name, no address and no root. `--no-history` turns it off.
- ea34c80: The build uses tsdown 0.23.10 with rolldown 1.5.1. Thus the names of the shared chunks of the package change. The public API does not change.
- Updated dependencies [667b632]
- Updated dependencies [667b632]
- Updated dependencies [667b632]
- Updated dependencies [667b632]
- Updated dependencies [ea34c80]
- Updated dependencies [f7d36d2]
  - @mark1russell7/netdiag@0.13.5

## 0.5.30

### Patch Changes

- 53df9e9: The command line uses `@mark1russell7/otel-ts` 0.16. That version installs no SDK package, so this package installs the packages of the entries that it imports. These are `/node/context` and `/node/export`, with the trace exporters of the two OTLP protocols. The API does not change.

## 0.5.29

### Patch Changes

- c90c5a8: The WHOIS socket keeps its side of the connection open after the query. The server `whois.iana.org` closes a half-closed connection with no answer, so each lookup of a top-level domain with no RDAP server had no registrar. From this version, an empty answer is an error, not an answer with no record.

## 0.5.28

### Patch Changes

- 0f012b7: The new probe `whoisProbe` gives the fact `dns.registration` from WHOIS (RFC 3912) for a zone that has no RDAP server. IANA gives the WHOIS server of the top-level domain, and the probe asks only the servers in `WHOIS_SERVERS`. `readWhois` reads the two common forms of an answer. The function `lookupNames` asks WHOIS for each zone that RDAP did not list. The command `netdiag names` sends the WHOIS queries over TCP port 43, with a rest of 2 seconds between two queries of a server.
- Updated dependencies [0f012b7]
  - @mark1russell7/netdiag@0.13.4

## 0.5.27

### Patch Changes

- 8b27624: The lockfile takes new versions of the build tools. The built files change, but the API does not change.
- b474243: The function `lookupNames` gives the parts of each name: the zones of the name and of its aliases, the name servers and the registrar of each zone, and the root CA of its certificate. `nameRecords` gives the records from the facts. The command `netdiag names` operates the lookup.
- Updated dependencies [689da7b]
- Updated dependencies [727772a]
- Updated dependencies [8b27624]
- Updated dependencies [b474243]
- Updated dependencies [e3f5452]
  - @mark1russell7/netdiag@0.13.3
