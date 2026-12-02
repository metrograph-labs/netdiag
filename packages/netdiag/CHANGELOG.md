# @mark1russell7/netdiag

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
