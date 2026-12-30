---
"@mark1russell7/netdiag": minor
---

netdiag finds the faults of the client computer and of its local network. The catalog has six new causes: `wifi.busy`, `wifi.refused`, `dhcp.none`, `address.conflict`, `resolver.slow` and `clock.wrong`. New probes read a second owner of an address with `arping` and the refused networks of the supplicant with `wpa_cli`. The HTTP probe reads the clock of the computer against the date of the server. `PARTS` and the type `Part` have the new part `computer`, so a full record over `Part` needs one more entry. The feature `ip.family` reads a family as broken also when it loses most of its echo requests and the other family loses none. The probability of a cause is rounded to 12 digits, so the noise of the arithmetic cannot change the order of two equal causes. The score of a lab counts a hit when each cause before the truth is alike to it, and it counts no hit of a fault for a diagnosis with no fault.
