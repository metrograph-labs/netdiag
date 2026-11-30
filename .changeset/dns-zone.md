---
"@mark1russell7/netdiag": patch
---

The probe `zoneProbe` gives the fact `dns.zone` for each name. The fact has the zone of the name, its primary server, its SOA serial number and its name servers. It follows each CNAME alias. `nodeResolveZone` is its port over `node:dns`. `LOOKUP_KINDS` has the new kind. The DNS server of the fixtures answers CNAME, SOA and NS queries.
