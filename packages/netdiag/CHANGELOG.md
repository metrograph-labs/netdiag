# @mark1russell7/netdiag

## 0.14.1

### Patch Changes

- 0e0a5d8: netdiag finds four more faults of one service. `zone.unreachable` tells that no name server of the zone of a name answers. `server.stall` tells that the server accepts a connection and its program reads nothing. `server.limit` tells that the server limits the count of the requests (status 429). `http.redirect-loop` tells that a URL redirects to itself. The new feature `http.answer` reads the last two, and an HTTP response has the new optional field `setsCookie`. Each of the four faults has a recovery action.
  
  A TCP connect with no TLS answer now has two causes: `path.mtu` and `server.stall`. An MTU search or a reference host with the same failure tells them apart. Without them, the two causes tie, and before the change `path.mtu` was first.
  
  `STANDARD_POLICY` and `STANDARD_CONCENTRATIONS` have the values of a new fit with the four faults. The cost of a needless action goes from 3 to 2. `rankProbes` and `chooseStep` compute the joint values of a probe in less time. `diagnose` keeps the likelihoods of the catalog, so it takes less than half of the time. The types of the API change only by optional fields.

## 0.14.0

### Minor Changes

- 20d7be1: netdiag finds the faults of the client computer and of its local network. The catalog has six new causes: `wifi.busy`, `wifi.refused`, `dhcp.none`, `address.conflict`, `resolver.slow` and `clock.wrong`. New probes read a second owner of an address with `arping` and the refused networks of the supplicant with `wpa_cli`. The HTTP probe reads the clock of the computer against the date of the server. `PARTS` and the type `Part` have the new part `computer`, so a full record over `Part` needs one more entry. The feature `ip.family` reads a family as broken also when it loses most of its echo requests and the other family loses none. The probability of a cause is rounded to 12 digits, so the noise of the arithmetic cannot change the order of two equal causes. The score of a lab counts a hit when each cause before the truth is alike to it, and it counts no hit of a fault for a diagnosis with no fault. `rankProbes` and `chooseStep` compute each probability of a value one time, so a choice of the next step takes half of the time.

### Patch Changes

- ed13d0f: The README file shows how a diagnosed fault gives the parts of a system stack. A test holds the layers of netdiag equal to the network layers of `@mark1russell7/system-stack`. The API does not change.

## 0.13.8

### Patch Changes

- Release the files that the current dependencies build. The shipped files differed from npm at the same version, and no code of the package changed (a dependency or tool update).

## 0.13.7

### Patch Changes

- 0865ffd: Each check of the command line sends one event `netdiag.diagnosis` in the span of the run. It has the id, the kind, the layer and the probability of the most probable cause, and the id and the gain of the next probe. It names no host. The new entry `@mark1russell7/netdiag/names` has the layers and the names of the telemetry, and it imports no `node:` module, so a page can use it. The resource of the telemetry of the command line no longer has the arguments of the command, because the target is one of them.

## 0.13.6

### Patch Changes

- 33d6e98: The function `diagnosisPort` fills the diagnosis port of `@mark1russell7/service/diagnosis`. A service that has a failure asks for its cause and gets one recovery action, inside the budget of the service. `recovered` tells when a wait on the network can end. The option `admit` of `visitTarget` holds the budget of a visit.

## 0.13.5

### Patch Changes

- 667b632: The policy of the recovery actions has a calibration map with a scale for each kind of action. `kindProbabilities` applies the slope and the bias of each kind to the log of its probability, after the two temperatures. The simulated world fits the scales on seeds that its gate does not read. Before, two bins of the stated confidence did not pass their calibration test. Now each bin passes, and the calibration error falls from 0.0075 to 0.0038. A calibration with no `scale` operates as before.
- 667b632: The probe `transparencyProbe` asks the public logs of Certificate Transparency for a name whose handshake has a private root. The new feature `tls.logged` tells a server with a private root from a proxy that opens the TLS. The option `logs` of `visitTarget` and the flag `--cert-logs` of `netdiag check` turn it on. Without them, no name goes to `crt.sh`.
  
  The causes `tls.cert-invalid` and `captive.portal` no longer explain a good TLS handshake. Before, a healthy site with a new private root got the action `stop`.
- 667b632: The new function `chooseStep` chooses between one more probe and the recovery action, by the least expected cost. A probe has its own price, and it saves the cost of a wrong action. The function gives the action when no probe saves more than its price. `rankProbes` operates as before.
- 667b632: The estimators are metrics of OpenTelemetry. `estimatesOf` gives the loss, the delay, its variation, the jitter, the retransmission timeout and the bandwidth of a fact in base units. `recordEstimates` records them in gauges, and `visitTarget` calls it for each fact. The command now exports its metrics and its log records with its spans. A log record keeps the interval of each estimate, and the span of the run has the most probable cause. No metric and no record names a host.
- ea34c80: The build uses tsdown 0.23.10 with rolldown 1.5.1. Thus the names of the shared chunks of the package change. The public API does not change.
- f7d36d2: Each field of the main records has a doc comment. Examples are `Diagnosis`, `Evidence`, `PathMtu`, `IcmpEcho`, `Target` and `ToolCommand`. The type files carry the comments, so an editor and a tool description show them. No type and no value changes.

## 0.13.4

### Patch Changes

- 0f012b7: The new probe `whoisProbe` gives the fact `dns.registration` from WHOIS (RFC 3912) for a zone that has no RDAP server. IANA gives the WHOIS server of the top-level domain, and the probe asks only the servers in `WHOIS_SERVERS`. `readWhois` reads the two common forms of an answer. The function `lookupNames` asks WHOIS for each zone that RDAP did not list. The command `netdiag names` sends the WHOIS queries over TCP port 43, with a rest of 2 seconds between two queries of a server.

## 0.13.3

### Patch Changes

- 689da7b: The probe `zoneProbe` gives the fact `dns.zone` for each name. The fact has the zone of the name, its primary server, its SOA serial number and its name servers. It follows each CNAME alias. `nodeResolveZone` is its port over `node:dns`. `LOOKUP_KINDS` has the new kind. The DNS server of the fixtures answers CNAME, SOA and NS queries.
- 727772a: The new probe `registrationProbe` gives the fact `dns.registration` for each name: the registered domain, its registry, its registrar and the end of the registration. The data comes from RDAP.
- 8b27624: The lockfile takes new versions of the build tools. The built files change, but the API does not change.
- b474243: The function `lookupNames` gives the parts of each name: the zones of the name and of its aliases, the name servers and the registrar of each zone, and the root CA of its certificate. `nameRecords` gives the records from the facts. The command `netdiag names` operates the lookup.
- e3f5452: The certificate of a TLS handshake gives the organization of its issuer (`issuerOrganization`) and of its root (`rootOrganization`). The two fields are optional, so a reader of the old fact does not change.
