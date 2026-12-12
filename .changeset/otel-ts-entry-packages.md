---
"@mark1russell7/netdiag-cli": patch
---

The command line uses `@mark1russell7/otel-ts` 0.16. That version installs no SDK package, so this package installs the packages of the entries that it imports. These are `/node/context` and `/node/export`, with the trace exporters of the two OTLP protocols. The API does not change.
