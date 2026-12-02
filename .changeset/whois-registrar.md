---
"@mark1russell7/netdiag": patch
"@mark1russell7/netdiag-cli": patch
---

The new probe `whoisProbe` gives the fact `dns.registration` from WHOIS (RFC 3912) for a zone that has no RDAP server. IANA gives the WHOIS server of the top-level domain, and the probe asks only the servers in `WHOIS_SERVERS`. `readWhois` reads the two common forms of an answer. The function `lookupNames` asks WHOIS for each zone that RDAP did not list. The command `netdiag names` sends the WHOIS queries over TCP port 43, with a rest of 2 seconds between two queries of a server.
