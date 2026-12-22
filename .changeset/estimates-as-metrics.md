---
"@mark1russell7/netdiag": patch
"@mark1russell7/netdiag-cli": patch
---

The estimators are metrics of OpenTelemetry. `estimatesOf` gives the loss, the delay, its variation, the jitter, the retransmission timeout and the bandwidth of a fact in base units. `recordEstimates` records them in gauges, and `visitTarget` calls it for each fact. The command now exports its metrics and its log records with its spans. A log record keeps the interval of each estimate, and the span of the run has the most probable cause. No metric and no record names a host.
