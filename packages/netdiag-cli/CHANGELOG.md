# @mark1russell7/netdiag-cli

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
