---
"@mark1russell7/netdiag": patch
"@mark1russell7/netdiag-cli": patch
---

The probe `transparencyProbe` asks the public logs of Certificate Transparency for a name whose handshake has a private root. The new feature `tls.logged` tells a server with a private root from a proxy that opens the TLS. The option `logs` of `visitTarget` and the flag `--cert-logs` of `netdiag check` turn it on. Without them, no name goes to `crt.sh`.

The causes `tls.cert-invalid` and `captive.portal` no longer explain a good TLS handshake. Before, a healthy site with a new private root got the action `stop`.
