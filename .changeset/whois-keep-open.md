---
"@mark1russell7/netdiag-cli": patch
---

The WHOIS socket keeps its side of the connection open after the query. The server `whois.iana.org` closes a half-closed connection with no answer, so each lookup of a top-level domain with no RDAP server had no registrar. From this version, an empty answer is an error, not an answer with no record.
