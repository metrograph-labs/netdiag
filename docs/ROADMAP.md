# Roadmap

This file is the plan of netdiag. The Status page of the site reads it.

netdiag finds the cause of a network problem at each layer of the stack, and gives the next step. The layers are the link, Wi-Fi, IP, the routes, DNS, TCP, TLS, HTTP and the path through the providers.

## The design

1. **Probes are adapters.** Each probe tells if it is available, runs, and parses its output into typed facts. A fact has a layer, a time, a source and a value.
2. **The core needs no outside tool.** It does DNS lookups, TCP connects, the timing of the TLS handshake and the timing of each HTTP phase in TypeScript.
3. **Outside tools are optional adapters.** Examples are `ping`, `traceroute`, `mtr`, `tshark` and `iperf3`. Each command starts with an argument list and no shell, through `@procedures/shell`.
4. **The diagnosis is a calculation.** A model of the parts and a catalog of faults give the probability of each cause from the facts.
5. **The next probe gives the most information.** The tool picks the probe with the largest expected information gain over the top causes.
6. **A lab gives the ground truth.** The labs inject each fault class on purpose, and netdiag must name it. A gate in CI holds the hit rate of each fault class.
7. **The scope rule.** Active probes run only against targets that the user owns or names. The core does no vulnerability scan.

### The parts and the faults

The model has these parts: the network interface, the Wi-Fi link, the gateway, the DNS resolver, the hops of each provider and the remote service. Each fault of the catalog is data. It tells what the fault predicts at each layer.

The rules of practice are the first likelihoods of the model. They are not fixed thresholds. The results of the labs then correct them.

| Facts | Most probable cause |
| --- | --- |
| The DNS lookup fails. | The chain stops at DNS. TCP, TLS and HTTP cannot start. |
| `ping` fails, and a TCP connect succeeds. | A filter blocks ICMP. The host is up. |
| The TCP connect gets "connection refused". | No program listens on the port. |
| The TCP connect times out. | A filter drops the packets. |
| The TLS handshake is slow, and the TCP connect is fast. | A proxy examines the TLS traffic. |
| The time to the first byte is slow, and the handshakes are fast. | The server is slow. |

### The metrics

- Jitter: the standard deviation of the round-trip times, and the estimator of RFC 3550, `J += (abs(D) - J) / 16`. `D` is the change of the transit time between two packets.
- Delay variation: the IP packet delay variation of RFC 3393.
- Loss: the one-way packet loss of RFC 7680.
- Retransmission timeout: the RTO of RFC 6298, with the smoothed RTT of Jacobson. By the rule of Karn, a retransmitted packet gives no sample.
- Bandwidth: packet pairs. The packet size, divided by the gap between the two packets at the receiver.
- MTU: the largest payload that passes with "do not fragment" set, plus 28 bytes for IPv4 and 48 bytes for IPv6. Each is the IP header (20 or 40) and the ICMP header (8).

The statistics come from `@mark1russell7/rigor-statistics`. The timers and the backoff come from `@mark1russell7/algebra`. The loops come from `@mark1russell7/service`.

### The ground truth

The network labs of [mark1russell7/systems](https://github.com/metrograph-labs/systems) inject each fault class on purpose:

- `@mark1russell7/harness`: Docker topologies, Toxiproxy, and `iptables` and `tc netem` in a sidecar with `NET_ADMIN`.
- `@mark1russell7/kind`: kind clusters with faults.
- containerlab through the harness, and virtual machines.
- Later: k3s.

The score is the hit rate of each fault class, from a confusion matrix. A gate in CI holds each rate. The lab runs need Docker, so only CI starts them.

ND-7 has four steps:

1. **The score.** A lab record has the true hypothesis and the diagnosis. `scoreLab` gives the confusion table, the recall of each hypothesis with its Wilson interval, and the Brier score. `labGate` holds the lower end of each recall. The table and the intervals come from `@mark1russell7/rigor-statistics`.
2. **The loopback lab.** The package `@netdiag/lab` starts real servers on lab addresses of `lo`: a resolver, the target, a reference host and a captive portal. `@mark1russell7/rigor-proxy` holds the first reply of a TLS proxy. Its 13 cases make the 10 fault classes of the loopback column and the control `none`. The workflow `lab.yml` runs 5 rounds in CI, because the times are part of the evidence. A case that does not show the signs of its fault gives no read.
3. **The kernel lab.** The command `packages/lab/src/kernel/main.ts` makes faults with real kernels in Docker, through `@mark1russell7/harness`. Each round has one world: a client, the router `gw`, the target, a reference host and a resolver. The agent in the client starts `visitTarget` of netdiag and writes one JSON line for each fact. The first slice has the cases `none`, `filter.drop`, `filter.icmp`, `path.loss` and `path.mtu`. The second slice adds `host.down`, `filter.reset` and `gateway.down`, with the faults of harness 0.16.2 and the passive probe `link.state`. The gate lists `ipv6.broken` with no bar, until the harness has IPv6. The workflow `lab-kernel.yml` starts 5 rounds in CI.
4. **The bars.** The bar of each class is the worst of 5 or more CI runs, minus their spread. `labBars` of netdiag gives them: the least lower end of the recall interval, minus 2 standard deviations of the lower ends (`noiseFloor` of `rigor-statistics`). A dispatch of a lab workflow with the inputs `runs` and `bars` starts the runs in a matrix, and its job `bars` computes the bars. Each lab job passes its file of `packages/lab/bars/` with `--bars`, and the lab checks are necessary for a merge.

### The coverage of the fault classes

The ladder of the coverage comes from the data of the labs. `coverage` of `@netdiag/lab` gives a cell for each fault class on each layer E0 to E6 of the lab (ND-17).

- Each fault class must have a test on each layer. The work ends only at zero gaps.
- A covered cell names its cases. A cell with a case and no bar is a gap. A proposed class of the fault grammar is a gap in each cell that is not impossible.
- A cell is impossible only when its class needs a trait that its layer cannot have. Each limit comes from the column "What it cannot prove" of S7.
- The file `packages/lab/bars/coverage.json` keeps the counts. A unit test fails when the counts change, so a rise of the gaps stops CI.
- The command `pnpm --filter @netdiag/lab roadmap` writes this part and the data of the site. A unit test fails when a file is not current.

<!-- coverage:start. The command `pnpm --filter @netdiag/lab roadmap` writes this part. Do not edit it. -->

- **588 gaps** in 658 cells: 94 classes on 7 layers. The classes of the catalog have 148 gaps, and the proposed classes have 440 gaps. 69 cells covered, and 1 cell impossible. The work ends only at zero gaps.

| Class | Layer | E0 | E1 | E2 | E3 | E4 | E5 | E6 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `interface.down` | `link` | ✓ 80 cases of `sim` | ✓ `interface.down` | ○ | ○ | ○ | ○ | ○ |
| `wifi.weak` | `wifi` | ✓ 80 cases of `sim` | ✓ `wifi.weak` | ○ | ○ | ○ | ○ | ○ |
| `wifi.busy` | `wifi` | ✓ 80 cases of `sim` | ✓ `wifi.busy` | ○ | ○ | ○ | ○ | ○ |
| `wifi.refused` | `wifi` | ✓ 80 cases of `sim` | ✓ `wifi.refused` | ○ | ○ | ○ | ○ | ○ |
| `dhcp.none` | `ip` | ✓ 80 cases of `sim` | ✓ `dhcp.none` | ○ | ○ | ○ | ○ | ○ |
| `address.conflict` | `ip` | ✓ 80 cases of `sim` | ✓ `address.conflict` | ○ | ○ | ○ | ○ | ○ |
| `host.down` | `ip` | ✓ 80 cases of `sim` | ✓ `host.down` | ◐ `host.down` | ◐ `host.down` | ✓ `host.down` | ○ | ○ |
| `filter.icmp` | `ip` | ✓ 80 cases of `sim` | ✓ `filter.icmp` | ◐ `filter.icmp` | ◐ `filter.icmp` | ✓ `filter.icmp` | ○ | ○ |
| `ipv6.broken` | `ip` | ✓ 80 cases of `sim` | ✓ `ipv6.no-route`, `ipv6.false-router` | ○ | ○ | ○ | ○ | ○ |
| `gateway.down` | `route` | ✓ 80 cases of `sim` | ✓ `gateway.down` | ◐ `gateway.down` | ◐ `gateway.down` | ✓ `gateway.down` | ○ | ○ |
| `path.loss` | `path` | ✓ 80 cases of `sim` | ✓ `path.loss`, `loss.last-link`, `loss.first-link` | ◐ `path.loss` | ◐ `path.loss` | ✓ `path.loss` | ○ | ○ |
| `path.mtu` | `path` | ✓ 80 cases of `sim` | ✓ `path.mtu` | ◐ `path.mtu` | ◐ `path.mtu` | ✓ `path.mtu` | ○ | ○ |
| `resolver.down` | `dns` | ✓ 80 cases of `sim` | ✓ `resolver.down/silent`, `resolver.down/absent`, `resolver.down` | ◐ `resolver.down` | ◐ `resolver.down` | ○ | ○ | ○ |
| `resolver.slow` | `dns` | ✓ 80 cases of `sim` | ✓ `resolver.slow` | ◐ `resolver.slow` | ◐ `resolver.slow` | ○ | ○ | ○ |
| `resolver.failing` | `dns` | ✓ 80 cases of `sim` | ✓ `resolver.failing` | ◐ `resolver.failing` | ◐ `resolver.failing` | ○ | ○ | ○ |
| `name.missing` | `dns` | ✓ 80 cases of `sim` | ✓ `name.missing` | ◐ `name.missing` | ◐ `name.missing` | ○ | ○ | ○ |
| `zone.unreachable` | `dns` | ✓ 80 cases of `sim` | ✓ `zone.unreachable` | ◐ `zone.unreachable` | ◐ `zone.unreachable` | ○ | ○ | ○ |
| `port.closed` | `tcp` | ✓ 80 cases of `sim` | ✓ `port.closed` | ◐ `port.closed` | ◐ `port.closed` | ○ | ○ | ○ |
| `filter.drop` | `tcp` | ✓ 80 cases of `sim` | ✓ `filter.drop` | ◐ `filter.drop` | ◐ `filter.drop` | ✓ `filter.drop` | ○ | ○ |
| `filter.reset` | `tcp` | ✓ 80 cases of `sim` | ✓ `filter.reset` | ◐ `filter.reset` | ◐ `filter.reset` | ✓ `filter.reset` | ○ | ○ |
| `server.stall` | `tcp` | ✓ 80 cases of `sim` | ✓ `server.stall` | ◐ `server.stall` | ◐ `server.stall` | ○ | ○ | ○ |
| `clock.wrong` | `tls` | ✓ 80 cases of `sim` | ✓ `clock.in-dates`, `clock.out-of-dates` | ○ | ○ | ○ | ○ | ○ |
| `tls.proxy` | `tls` | ✓ 80 cases of `sim` | ✓ `tls.proxy` | ○ | ○ | ○ | ○ | ○ |
| `tls.cert-invalid` | `tls` | ✓ 80 cases of `sim` | ✓ `tls.cert-invalid/expired`, `tls.cert-invalid/wrong-name` | ◐ `tls.cert-invalid` | ◐ `tls.cert-invalid` | ○ | ○ | ○ |
| `tls.mismatch` | `tls` | ✓ 80 cases of `sim` | ✓ `tls.mismatch` | ○ | ○ | ○ | ○ | ○ |
| `captive.portal` | `http` | ✓ 80 cases of `sim` | ✓ `captive.portal` | ○ | ○ | ○ | ○ | ○ |
| `server.slow` | `http` | ✓ 80 cases of `sim` | ✓ `server.slow` | ◐ `server.slow` | ◐ `server.slow` | ○ | ○ | ○ |
| `server.error` | `http` | ✓ 80 cases of `sim` | ✓ `server.error` | ◐ `server.error` | ◐ `server.error` | ○ | ○ | ○ |
| `server.limit` | `http` | ✓ 80 cases of `sim` | ✓ `server.limit` | ◐ `server.limit` | ◐ `server.limit` | ○ | ○ | ○ |
| `http.redirect-loop` | `http` | ✓ 80 cases of `sim` | ✓ `http.redirect-loop` | ◐ `http.redirect-loop` | ◐ `http.redirect-loop` | ○ | ○ | ○ |
| `proxy.error` | `http` | ✓ 80 cases of `sim` | ✓ `proxy.error` | ○ | ○ | ○ | ○ | ○ |

| Proposed class | Layer | E0 | E1 | E2 | E3 | E4 | E5 | E6 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `link.flap` | `link` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `link.errors` | `link` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `link.slow` | `link` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `link.duplex` | `link` | ◌ | ◌ | ◌ | ◌ | ⊘ [1] | ◌ | ◌ |
| `link.storm` | `link` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `link.vlan` | `link` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `link.mac-table` | `link` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `link.mtu` | `link` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `link.port-blocked` | `link` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `wifi.down` | `wifi` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `wifi.flap` | `wifi` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `wifi.multicast` | `wifi` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `wifi.power-save` | `wifi` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `wifi.rogue` | `wifi` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `dhcp.rogue` | `ip` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `arp.spoof` | `ip` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `dhcp.full` | `ip` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `address.wrong` | `ip` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `arp.stale` | `ip` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `ipv6.no-router` | `route` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `route.wrong` | `route` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `ipv6.rogue-router` | `route` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `nat.full` | `route` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `nat.hairpin` | `route` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `gateway.flap` | `route` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `path.delay` | `path` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `path.jitter` | `path` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `path.reorder` | `path` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `path.duplicate` | `path` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `path.corrupt` | `path` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `path.rate` | `path` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `path.queue` | `path` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `path.asymmetric` | `path` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `path.black-hole` | `path` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `path.loop` | `path` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `path.hijack` | `path` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `path.leak` | `path` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `path.flap` | `path` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `path.no-route` | `path` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `zone.lame` | `dns` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `dns.wrong-record` | `dns` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `dns.intercept` | `dns` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `dns.poison` | `dns` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `cache.stale` | `dns` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `dnssec.bogus` | `dns` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `dns.blocked` | `dns` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `dns.tcp-blocked` | `dns` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `resolver.lossy` | `dns` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `resolver.limit` | `dns` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `resolver.clock` | `dns` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `dns.fragments` | `dns` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `dns.loop` | `dns` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `filter.ecn` | `tcp` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `nat.timeout` | `tcp` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `server.backlog` | `tcp` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `tcp.options` | `tcp` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `tcp.proxy` | `tcp` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `tls.blocked` | `tls` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `tls.large-hello` | `tls` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `proxy.auth` | `http` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `cdn.stale` | `http` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `http.version` | `http` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |
| `cdn.wrong-content` | `http` | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ | ◌ |

- The key: ✓ covered. ◐ a gap: a case and no bar. ○ a gap: no case. ◌ a gap: no class in the catalog. ⊘ impossible on the layer. A covered cell names its cases.
- The layers, from [the table of S7](https://github.com/metrograph-labs/systems/blob/main/docs/S7.md#the-layers):
  - E0: Code on a false clock. State: Today. It cannot prove: any real time.
  - E1: Processes and containers on one kernel. State: Today. It cannot prove: a second kernel, a separate clock, a reboot, a loss of power.
  - E2: A cluster of containers on one kernel. State: Today. It cannot prove: a kernel for each node, a loss of a node with no signal.
  - E3: A routed fabric of containers on one kernel. State: New. It cannot prove: the kernel or the forwarding hardware of a router.
  - E4: Virtual machines, each with its own kernel. State: New. It cannot prove: a physical NIC, real zones.
  - E5: Images of vendor routers in virtual machines. State: Later. It cannot prove: the forwarding chip of the router.
  - E6: Real hardware and clouds. State: Waits on the owner. It cannot prove: nothing that the plan covers.
- The reasons of the impossible cells:
  1. E4 cannot prove "A physical NIC". Thus it cannot have a physical NIC or its firmware. Source: S7, the table "The layers", row E4, column "What it cannot prove".
- The worlds: Simulated network (E0), Loopback (E1), Kernel (E1), Kernel, host cases (E1), Kernel, where cases (E1), Network, kind (E2), Network, containerlab (E3), Kernel, VM guest (E4).
- The control `none`. Simulated network: 80 cases, a bar. Loopback: 1 case, a bar. Kernel: 1 case, a bar. Kernel, host cases: 2 cases, a bar. Kernel, where cases: 1 case, a bar. Network, kind: 1 case, no bar. Network, containerlab: 1 case, no bar. Kernel, VM guest: 1 case, a bar.

<!-- coverage:end -->

### The order of the classes on E1

The layer E1 is processes and containers on one kernel. This part tells which class gets a bar there next, and why the other classes have none yet.

- The order is data: `HOME_ORDER` in `packages/lab/src/home.ts`. Each class with no bar has the step that it waits for.
- A unit test fails when a class of the catalog has no bar on E1 and no reason. It also fails when a class with a bar keeps its reason.
- The same command writes this part.

<!-- home:start. The command `pnpm --filter @netdiag/lab roadmap` writes this part. Do not edit it. -->

The order is a judgement, and not a count of real faults. Its rules are, from the strongest to the weakest:

- A fault of a part that each visit uses comes before a fault of a part that few visits use.
- A fault that comes with normal use, for example distance or load, comes before a fault that needs a wrong setting or a broken part.
- A fault of a part in the building comes before a fault of one server.

| Place | Class | Why a person meets it | The bar on E1 |
| ---: | --- | --- | --- |
| 1 | `wifi.weak` | Most devices use Wi-Fi, and distance and walls make each radio link weaker. | A bar: `wifi.weak`. |
| 2 | `wifi.busy` | The networks of the neighbors use the same channels, most of all in the evening. | A bar: `wifi.busy`. |
| 3 | `resolver.slow` | Each new page needs a resolver, and the resolver is often the small router of the home. | A bar: `resolver.slow`. |
| 4 | `path.queue` | One large upload fills the queue of the access link, and each other device then waits. | Waits for a fact of netdiag. `tc netem` can make the queue. But netdiag sends no load, so it cannot compare the delay with a load and without one. |
| 5 | `interface.down` | A person pulls a cable, or sets a device to flight mode. | A bar: `interface.down`. |
| 6 | `wifi.refused` | A person types a wrong passphrase, or the passphrase of the network changes. | A bar: `wifi.refused`. |
| 7 | `dhcp.none` | A router that starts again gives no address for some minutes. | A bar: `dhcp.none`. |
| 8 | `path.delay` | Satellite links, mobile links and far servers have a long delay on each visit. | Waits for a fact of netdiag. `tc netem` can make the delay. But netdiag does not know the normal delay of a path, so it cannot tell a fault from a far server. |
| 9 | `ipv6.broken` | Many providers give IPv6, and a wrong router setting breaks it with no sign, because IPv4 still works. | A bar: `ipv6.no-route`, `ipv6.false-router`. |
| 10 | `server.limit` | Many persons of one office have one public address, so a server counts them as one client. | A bar: `server.limit`. |
| 11 | `proxy.error` | Some offices send each request through a proxy, and the proxy can fail. | A bar: `proxy.error`. |
| 12 | `clock.wrong` | A device with an empty battery starts with a wrong date, and each certificate then looks wrong. | A bar: `clock.in-dates`, `clock.out-of-dates`. |
| 13 | `address.conflict` | Two devices get the same address when a person sets one by hand. | A bar: `address.conflict`. |
| 14 | `proxy.auth` | Some offices have a proxy that asks for a sign-in. | Waits for a fact of netdiag. netdiag sends no request through the proxy that the system names, so it does not see the status 407. |
| 15 | `dns.blocked` | Some networks let DNS queries go only to their own resolver. | Waits for a fact of netdiag. netdiag asks one resolver in each visit. The fault shows only against a second resolver. |
| 16 | `zone.unreachable` | The name servers of one site fail, and each other site works. | A bar: `zone.unreachable`. |
| 17 | `server.stall` | The program of one server stops its work, and its port stays open. | A bar: `server.stall`. |
| 18 | `http.redirect-loop` | One server has two redirect rules that oppose each other. | A bar: `http.redirect-loop`. |

<!-- home:end -->

### The fault atlas

The fault atlas is data: `FAULT_ATLAS` in `packages/lab/src/atlas.ts` (ND-17). Each entry is a fault of real networks, with its layer, its signs, the world that can make it, and its sources. Each source is a section of an RFC or a public report, and each was read before it was cited.

- An entry with no class of the catalog is a gap of the catalog. The entry proposes a class.
- An entry of a class with no case is a gap of the labs. An entry with IPv6 counts only the cases of a world with IPv6.
- The same command writes these tables. The same unit test fails when they are not current.

<!-- atlas:start. The command `pnpm --filter @netdiag/lab roadmap` writes this part. Do not edit it. -->

| Layer | Entries | Covered | Gap: no bar | Gap: no case | Gap: no class |
| --- | --- | --- | --- | --- | --- |
| `link` | 2 | 1 | 0 | 0 | 1 |
| `wifi` | 4 | 3 | 0 | 0 | 1 |
| `ip` | 6 | 5 | 0 | 0 | 1 |
| `route` | 5 | 1 | 0 | 0 | 4 |
| `path` | 9 | 3 | 0 | 0 | 6 |
| `dns` | 10 | 5 | 0 | 0 | 5 |
| `tcp` | 6 | 4 | 0 | 0 | 2 |
| `tls` | 6 | 6 | 0 | 0 | 0 |
| `http` | 7 | 6 | 0 | 0 | 1 |
| All | 55 | 34 | 0 | 0 | 21 |

| World | Entries | Covered | Gap: no bar | Gap: no case | Gap: no class |
| --- | --- | --- | --- | --- | --- |
| Loopback | 18 | 17 | 0 | 0 | 1 |
| Kernel | 19 | 16 | 0 | 0 | 3 |
| containerlab | 15 | 1 | 0 | 0 | 14 |
| VMs | 3 | 0 | 0 | 0 | 3 |

- The atlas has 55 entries. 34 name a class of the catalog, and 21 have no class.
- The gaps of the catalog. The atlas proposes 20 classes:
  - `link.storm` (`link`, containerlab): `link.switching-loop`.
  - `wifi.multicast` (`wifi`, VMs): `wifi.multicast-loss`.
  - `dhcp.rogue` (`ip`, containerlab): `ip.dhcp-rogue`.
  - `ipv6.no-router` (`route`, VMs): `route.ipv6-no-advert`.
  - `ipv6.rogue-router` (`route`, VMs): `route.ipv6-rogue-advert`.
  - `nat.full` (`route`, containerlab): `route.nat-exhaustion`.
  - `nat.hairpin` (`route`, containerlab): `route.nat-no-hairpin`.
  - `path.black-hole` (`path`, containerlab): `path.dropped-prefix`.
  - `path.loop` (`path`, containerlab): `path.routing-loop`.
  - `path.asymmetric` (`path`, containerlab): `path.asymmetric-filter`.
  - `path.hijack` (`path`, containerlab): `path.bgp-hijack`.
  - `path.leak` (`path`, containerlab): `path.bgp-leak`.
  - `path.queue` (`path`, Kernel): `path.full-queue`.
  - `zone.lame` (`dns`, containerlab): `dns.lame-delegation`.
  - `dnssec.bogus` (`dns`, containerlab): `dns.dnssec-bogus`, `dns.dnssec-expired`.
  - `cache.stale` (`dns`, containerlab): `dns.stale-cache`.
  - `dns.fragments` (`dns`, Kernel): `dns.fragments-dropped`.
  - `filter.ecn` (`tcp`, Kernel): `tcp.ecn-blocked`.
  - `nat.timeout` (`tcp`, containerlab): `tcp.nat-idle-timeout`.
  - `proxy.auth` (`http`, Loopback): `http.proxy-authentication`.

<!-- atlas:end -->

### The fault grammar

The fault grammar is data: `FAULT_GRAMMAR` in `packages/lab/src/grammar.ts` (ND-17). Each fault is a term: a layer, a mode, a place, a severity and an optional second fault.

- The grammar is a space of `@mark1russell7/strategy-space`. Thus each term has an id, and the space has counts and seeded samples.
- Each pair of a layer and a mode is an option, an alias of an option, or a reason. A test checks that each pair has one decision.
- The rules of the classes give each term its class. The class needs each trait that each of its terms needs.
- Each entry of the atlas has its term. A test fails when the term does not give the class of the entry. Thus the atlas checks that the grammar misses no real fault.
- The same command writes this table. The same unit test fails when it is not current.

<!-- grammar:start. The command `pnpm --filter @netdiag/lab roadmap` writes this part. Do not edit it. -->

- The grammar has 24 modes, 10 places and 87 options. Of the 216 pairs of a layer and a mode, 87 are options, 119 are aliases of an option, and 10 have a reason. The grammar gives 94 classes. The grid with 3 levels has 545 terms of one fault and 297,025 terms of two faults.

| Mode | link | wifi | ip | route | path | dns | tcp | tls | http |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `down` | `interface.down` | `wifi.down` | `host.down`, `dhcp.none` | `gateway.down` | `path.black-hole` | `zone.unreachable`, `resolver.down` | → `tcp/missing` | → `tcp/missing` | → `http/refuse` |
| `flap` | `link.flap` | `wifi.flap` | → `ip/rogue` | `gateway.flap` | `path.flap` | → `dns/loss` | → `tcp/missing` | → `tcp/missing` | → `http/refuse` |
| `loss` | → `link/corrupt` | `wifi.multicast`, `wifi.weak`, `wifi.busy` | → `path/loss` | → `path/loss` | `path.loss` | `resolver.lossy` | → `path/loss` | → `path/loss` | → `path/loss` |
| `corrupt` | `link.errors` | → `wifi/loss` | → `path/corrupt` | → `path/corrupt` | `path.corrupt` | → `dns/wrong` | → `path/corrupt` | → `path/corrupt` | → `http/wrong` |
| `delay` | → `path/queue` | `wifi.power-save` | → `path/delay` | → `path/delay` | `path.delay` | `resolver.slow` | → `tcp/exhaust` | → `http/delay` | `server.slow` |
| `jitter` | → `path/jitter` | → `wifi/loss` | → `path/jitter` | → `path/jitter` | `path.jitter` | → `path/jitter` | → `path/jitter` | → `path/jitter` | → `path/jitter` |
| `reorder` | → `path/reorder` | → `path/reorder` | → `path/reorder` | → `path/reorder` | `path.reorder` | → `path/reorder` | → `path/reorder` | → `path/reorder` | → `path/reorder` |
| `duplicate` | → `link/loop` | → `path/duplicate` | `address.conflict` | → `path/duplicate` | `path.duplicate` | → `path/duplicate` | → `path/duplicate` | → `path/duplicate` | → `path/duplicate` |
| `rate` | `link.slow` | → `wifi/loss` | → `path/rate` | → `path/rate` | `path.rate` | → `dns/exhaust` | → `path/rate` | → `path/rate` | → `http/exhaust` |
| `queue` | → `path/queue` | → `path/queue` | → `path/queue` | → `path/queue` | `path.queue` | → `path/queue` | → `path/queue` | → `path/queue` | → `path/queue` |
| `size` | `link.mtu` | → `link/size` | → `path/size` | → `path/size` | `path.mtu` with `path/filter` (kind `icmp-too-big`) | `dns.fragments` | → `path/size` | `tls.large-hello` | → `http/refuse` |
| `filter` | `link.port-blocked` | → `wifi/refuse` | `filter.icmp` | `nat.hairpin` | `path.asymmetric`, `path.mtu` with `path/size` | `dns.tcp-blocked`, `dns.blocked` | `filter.ecn`, `filter.drop` | `tls.blocked` | → `http/refuse` |
| `refuse` | → `link/filter` | `wifi.refused` | → `path/missing` | → `path/missing` | → `path/missing` | `resolver.failing` | `filter.reset` | → `tls/mismatch` | `proxy.auth`, `proxy.error`, `server.error` |
| `missing` | → `link/down` | → `wifi/down` | `ipv6.broken` | `ipv6.no-router` | `path.no-route` | `name.missing` | `port.closed` | → `tls/wrong` | ⊘ [1] |
| `wrong` | `link.vlan` | → `link/wrong` | `address.wrong` | `route.wrong` | `path.leak` | `zone.lame`, `dns.wrong-record` | → `dns/wrong` | `tls.cert-invalid` | `cdn.wrong-content` |
| `stale` | → `ip/stale` | → `ip/stale` | `arp.stale` | → `route/wrong` | → `path/down` | `cache.stale` | → `tcp/expire` | → `tls/expire` | `cdn.stale` |
| `rogue` | → `ip/rogue` | `wifi.rogue` | `arp.spoof`, `dhcp.rogue` | `ipv6.rogue-router` | `path.hijack` | `dns.poison` | → `tcp/refuse` | → `tls/intercept` | → `http/intercept` |
| `exhaust` | `link.mac-table` | → `wifi/refuse` | `dhcp.full` | `nat.full` | `path.black-hole` | `resolver.limit` | `server.backlog`, `nat.full` | → `http/exhaust` | `server.limit` |
| `expire` | → `link/filter` | → `wifi/flap` | → `ip/down` | → `route/missing` | → `path/flap` | `dnssec.bogus` | `nat.timeout` | `tls.cert-invalid` | → `tcp/expire` |
| `loop` | `link.storm` | → `link/loop` | → `path/loop` | → `path/loop` | `path.loop` | `dns.loop` | → `path/loop` | → `path/loop` | `http.redirect-loop` |
| `intercept` | → `ip/rogue` | → `wifi/rogue` | → `ip/rogue` | → `route/rogue` | → `path/rogue` | `dns.intercept` | `tcp.proxy` | `tls.proxy` | `captive.portal` |
| `mismatch` | `link.duplex` | → `wifi/refuse` | → `ip/wrong` | → `route/wrong` | → `path/size` | `dnssec.bogus` | `tcp.options` | `tls.mismatch` | `http.version` |
| `skew` | ⊘ [2] | → `tls/skew` | ⊘ [2] | ⊘ [2] | ⊘ [2] | `resolver.clock` | ⊘ [2] | `clock.wrong` | → `tls/skew` |
| `stall` | ⊘ [3] | → `wifi/loss` | ⊘ [3] | ⊘ [3] | ⊘ [3] | → `dns/down` | `server.stall` | → `tcp/stall` | → `tcp/stall` |

- The key: a cell names the classes of its option. → names the option of an alias. ⊘ names the reason that the pair has no fault.
- The reasons:
  1. A missing page is a fault of the program of the server or of the address, not of the network.
  2. The parts of this layer measure only intervals. They do not compare the time of a clock with a time in the data.
  3. Only a connection can stall: a part accepts it and then sends nothing. This layer has no connection.
- The rules of two faults:
  - `path/size` and `path/filter` (kind `icmp-too-big`), with one family: `path.mtu`. A small MTU on the path and a filter of the ICMP message that tells the size make a black hole for large packets.

<!-- grammar:end -->

### The licenses of the outside tools

The table of licenses is data: `TOOL_LICENSES` in the entry `@mark1russell7/netdiag/tools` (ND-3). The project bundles no tool with a restrictive license.

| Tool | License | In netdiag |
| --- | --- | --- |
| `ping` | The license of the operating system | Optional adapter |
| `traceroute` | GPL on Linux | Optional adapter |
| `mtr` | GPL | Optional adapter |
| `tshark` | GPL | Optional adapter |
| `iperf3` | BSD | Optional adapter |
| `iw` | ISC | Optional adapter |
| `netsh` | The license of the operating system | Optional adapter |
| `system_profiler` | The license of the operating system | Optional adapter |
| `nmap` | NPSL | Not bundled |
| `masscan` | AGPL | Not bundled |
| Speedtest CLI | Ookla EULA | Not bundled |

### The command-line tool

The package `@mark1russell7/netdiag-cli` has the program `netdiag` (ND-8). The core package has no dependency of the command line. The command `netdiag check <target>` has these steps:

1. `planCheck` reads the options and makes the grants of the scope.
2. `visitTarget` reads the link and the Wi-Fi link of this computer. Then it probes the target, each reference host and the gateway. The outside tools start through `runCommand` of `@procedures/shell`.
3. `readEvidence` and `diagnose` give the probability of each cause. A fact of the target gives primary evidence.
4. `rankProbes` gives the next step. Each candidate is one probe of one role, with the features that the evidence does not have.

The scope grants only the target, each reference host, the DNS resolver, the gateway and each range of `--grant`. The visit adds each address that the resolver gives for a granted name. The [README of the package](../packages/netdiag-cli/README.md) tells the options and the output.

## Items

The first path is ND-1, then ND-2 and ND-4, then ND-7. Priority P0 comes first. The size is S, M or L.

The status words are `active`, `waiting`, `blocked`, `later`, `done` and `dropped`. A `later` item with each need done is ready.

| ID | Item | Status | Priority | Size | Area | Needs | Summary |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ND-1 | The fact and probe model | done | P0 | M | core | - | The types of a fact: the layer, the time, the source and the value. The contract of a probe: available, run and parse. Each probe tells if it is active. The core starts an active probe only against a target that the user owns or names. |
| ND-2 | Native probes: DNS, TCP, TLS and HTTP | done | P0 | L | probes | ND-1 | DNS lookups, TCP connects, the time of the TLS handshake and the time of each HTTP phase, in TypeScript on the `node:` modules. They need no outside tool. Tests run each probe against local servers. |
| ND-3 | Adapters of outside tools, with the license table as data | done | P1 | M | probes | ND-1 | Optional adapters for `ping`, `traceroute`, `mtr`, `tshark` and `iperf3`, in the entry `@mark1russell7/netdiag/tools`. A host parameter starts each command with an argument list and no shell. The function `commandHost` makes a host from `runCommand` of `@procedures/shell`, and the CLI (ND-8) gives it. The license of each tool is a row of data. The `ping` adapter and its readers are the first step. The second step is the adapters of `traceroute` (`tracert` on Windows) and `mtr`, with the fact kinds `path.trace` and `path.report`. The third step is the adapters of `iperf3` and `tshark`, with the fact kinds `path.throughput` and `path.capture`. |
| ND-4 | The fault catalog and the probability model | done | P0 | L | diagnosis | ND-1 | A model of the parts and a catalog of faults as data. Each fault tells what it predicts at each layer. The readers change the facts of the probes into evidence. The model gives the probability of each cause. The rules of practice are the first likelihoods. |
| ND-5 | The choice of the next probe | done | P1 | M | diagnosis | ND-4 | The tool picks the probe with the largest expected information gain over the top causes. `rankProbes` and `featuresOf` shipped in 0.1.2. The command-line tool (ND-8) shows the next step. |
| ND-6 | The metric estimators | done | P2 | M | metrics | ND-1, ND-3 | Jitter, delay variation, loss, the retransmission timeout, packet-pair bandwidth and the MTU, as "The metrics" tells. The statistics come from `@mark1russell7/rigor-statistics`. Step 1: the estimators from the facts `icmp.echo` and `path.capture`. Step 2: the probe `path.mtu`, a search with "do not fragment" over `ping`, and the feature `path.mtu`. Step 3: the visit searches the MTU after a TLS or HTTP time-out, and `netdiag check` gets `--mtu` and a next step for it. Step 4: the kernel case `path.mtu` uses the search. Since harness 0.16.3, the `mtu` fault of the harness drops each protocol, not only TCP. The estimates are also metrics of OpenTelemetry: `recordEstimates` sets a gauge for each one, and the command exports them with a log record that has the interval. |
| ND-7 | Lab ground truth and the accuracy gate | done | P0 | L | ground truth | ND-2, ND-4 | The labs of `mark1russell7/systems` inject each fault class, and netdiag must name it. A confusion matrix gives the hit rate of each class, and a gate in CI holds each rate. The runs need Docker, so only CI starts them. |
| ND-8 | The command-line tool | done | P1 | M | cli | ND-2, ND-5 | The program `netdiag` is in the package `@mark1russell7/netdiag-cli` 0.1.0. The command `netdiag check <target>` gives the probable causes, their probabilities and the next step. The arguments and the help come from `@procedures/cli-kit`. The probes come from `visitTarget` of netdiag (ND-7, step 3), and the next step from `rankProbes` (ND-5). |
| ND-9 | Views on the site | done | P2 | M | site | ND-8 | Demo 4 of the site reads a report of `netdiag check` and shows three views. The flow gives the state and the observations of each layer. The rings give the probability of each part of the network. The timeline gives the time of each fact. `readFact` and `readCheckReport` check the report, and the lab writes 13 sample reports (netdiag 0.4.1). |
| ND-10 | Wi-Fi facts for each operating system | done | P2 | M | probes | ND-1, ND-3 | The signal, the noise, the channel, the rate and the roams of the Wi-Fi link, as typed facts. Each operating system has its own adapter. Step 1: the adapters of `iw`, `system_profiler` and `netsh`, the reader of `wifi.signal` and `wifiChanges`. Step 2: the visit and `netdiag check` read the Wi-Fi link. The kernel lab has no Wi-Fi, so its agent does not read it. |
| ND-11 | The path through the providers | done | P2 | M | probes | ND-3 | The registered network and the holder of each hop of a route. Thus a fault gets the name of the provider network where it starts. The probe `rdap.owner` looks up each public hop in RDAP, at the registry of the bootstrap of IANA. `netdiag check --owners` sends the lookups through `polite-crawler`. The diagnosis names the networks where the loss of a path starts. Only ARIN gives an origin AS (netdiag 0.5.3). |
| ND-12 | Each probe of a visit as one candidate | done | P1 | S | diagnosis | ND-5 | `rankProbes` takes the 7 features of an HTTPS request (0.1.6). The limit of joint values is 65536. A test holds each probe of the package under it. |
| ND-13 | One HTTPS candidate in `netdiag check` | done | P2 | S | cli | ND-8, ND-12 | The next step of an `https` check takes the HTTPS request as one candidate with its 7 features, as the site demo does. The TLS handshake stays a cheaper candidate (netdiag-cli 0.3.0). |
| ND-14 | The start of a loss on the site | done | P3 | S | site | ND-9, ND-11, ND-15 | Demo 4 of the site shows where the loss of each path starts, and the networks of those hops. The data comes from the facts of a report, with `lossOrigins`. The sample report with a loss comes from the where cases of the kernel lab. The job `where` writes these samples, with the lookups of the owners and the origins. `lookupGrants` gives the grants of the lookups (netdiag 0.5.6, #51). |
| ND-15 | The lab gate of the start of a loss | done | P2 | M | ground truth | ND-11 | The where cases of the kernel lab put a loss on one link of the path, or no loss. Then `lossStart` must give the part of the path where the loss starts. Step 1 (#47): the cases and their records, with no bar. Step 2 (#48): the gate of the where cases. Step 3 (#86): the bars from 5 runs in CI, in `packages/lab/bars/where.json`. Each of the 75 runs gave a read, and each case hit in 25 of 25 reads. Thus each bar is 0.565, the Wilson low end of 5 of 5. |
| ND-16 | The origin AS of each hop | done | P3 | S | probes | ND-11 | The AS number of each hop. In RDAP, only ARIN gives it. The second source is the DNS of Team Cymru, the source of `mtr -z`: a TXT query under `origin.asn.cymru.com` or `origin6.asn.cymru.com` gives the BGP prefix and its origin AS. `netdiag check --owners` shows the AS of each hop, and the two values when RDAP and the DNS do not agree (netdiag 0.5.5, #49). |
| ND-17 | netdiag learns on simulated networks | active | P2 | L | ground truth | ND-15 | The labs make each fault class of real networks in seeded worlds. A gap is not a pass. Each class must have a test on each layer E0 to E6 of the lab. The item is done only at zero gaps. Step 1: the coverage query, the fault atlas and the fault grammar. Step 2: the simulated world on E0, with 80 seeded cases of each class and their bars. Step 3: the weak points that the simulated world found, with its bars as the measure. The reaches of a fault as a set, the evidence of a broken family, the signs of a loss on a connect, the DNS tries, the evidence of a wired link, the DNS errors of a down interface, the MTU search below the floor of IPv6, the degrees of a loss, the class `proxy.error`, the silent visits of the simulated world, the healthy rest of a prediction, the loss to the gateway, the signs of a loss, the tries of each step, the modes of a fault and the grid of a loss are done. The class `resolver.slow`, with the feature `dns.time`, is next. One `dns.answer` for each DNS query comes after it. Most other misses of `path.loss` lost 1 ping of 20, or lost each DNS query. Step 6 sends more probes for them. It also reads the sample of a silent resolver on the site, which reads as `gateway.down` with no gateway to ping. Step 4: one PR for each new class, with its features, its case and its bar. The classes `zone.unreachable`, `server.stall`, `server.limit` and `http.redirect-loop` have a case and a bar on E0 and on E1. Step 5: seeded worlds of 3, 30 and 300 nodes in containerlab and in VMs of the harness (SYS-77), with fault plans of `rigor-chaos`. The harness gets three parts of it. SYS-92 puts fault plans on the fabric of E3, and SYS-137 then gives a kind world for E2. SYS-136 operates any command in a VM guest for E4. The kernel lab operates there on each push to main, and seven classes have a bar on E4. The network lab has a case of 19 classes for kind (E2) and for containerlab (E3). Its bars wait for its workflow and for five runs on each layer. The host cases wait for a guest kernel with `mac80211_hwsim`. Step 6: a gate on the recall, the precision and the count of next probes, with a demo of each world on the site. The score of two independent faults on E0, in review: the first cause is one of the two faults in 1,861 of 1,900 cases. Its weak pairs are in `packages/lab/bars/pairs.json`. The pair `ipv6.broken` and `port.closed` reads as `host.down` and is first to correct. |
| ND-18 | The recovery action of a service | active | P1 | L | diagnosis | ND-17 | netdiag fills the diagnosis port of `@mark1russell7/service` as an add-on. `chooseAction` takes the kind of action with the least expected cost over the variants. The costs and the calibration map are data in `STANDARD_POLICY`. The simulated world fits them on five seed sets that its gate does not use. The harmful cost keeps the harm of each class at 0.05 or under it on each set. The gate holds the harm and the correct low end of each class. The limits of the correct low end come from five other seed sets: the gate seeds and four more. A test holds that the fit seeds and these seeds are apart. The harm high end is the worse of a Wilson interval and a bootstrap over the terms. Step 1: the choice by cost, the calibration map and the limits, done (0.11.1). Step 2: a reliability table and the calibration errors of the actions over all cases, with a gate, in review. The forecasts of one class are not calibrated by design, because the class is a part of the truth. Step 3a, in review: the repeats of one feature and role follow a fitted Dirichlet-multinomial law. A needless cost keeps the false actions on healthy targets under the limit. The baseline stage, done (0.13.0): netdiag keeps a keyed hash of the root of each host from its good checks. A root that a good check saw explains the trust of the handshake. A new root is a sign of an interception. A public trust is not, because a public authority cannot give a certificate for an interception. The correct share of the gate counts only the cases outside the known gaps, as the bars do. A second gate holds the false actions on healthy targets at 0.05, with the cases of the gaps. The bin test, done (#85): each bin of the top label with 30 cases or more gets an exact test of its hits against the sum of its probabilities, with the Holm correction over the bins. The gate fails on a bin that fails, unless a list has the bin with its cause and its end. The three calibration errors stay as trend numbers, with their limits. The fix of the calibration map, in work: after the two temperatures, each kind of action gets a slope and a bias (vector scaling, `vectorScaling` of `rigor-statistics` 0.2.16). At each pair of temperatures, the fit takes the scales by maximum likelihood, and the pair with the least log loss wins. The fix must remove the two known bins, with a prediction before the run. Step 3b: a probe is an action of the same choice, with its cost in time and load. Its expected cost adds the expected cost of the best action after its outcomes. The choice stops when no probe pays for itself. The function `chooseStep` makes this choice for one probe ahead, done. The price of a probe is an input, because no lab fits it yet. The gate is done: `bars/steps.json` has the cost, the harm and the probes of each group of cases at each price. In the plan of all classes and for a private root, the probes pay for themselves. At the border of two degrees of a loss they do not, because more echo requests do not move the case to one degree. Step 4: the action gates of the loopback and kernel worlds, done. Each class has the bar of its diagnoses for its correct actions, and a test holds the harm at 0.05. The where cases score the place of a loss, so they need a case with an action first. Step 5: the estimators go out as OpenTelemetry metrics through `otel-ts`, done. Step 6: `diagnosisPort` fills the port of the service (its entry `/diagnosis`) by structure, with the budget of the service, in review. Next: a lab cell that runs the service with the port and counts its correct actions. |
| ND-19 | One catalog of the layers of the network | done | P2 | S | core | ND-18 | One catalog of layers gets its home in the core of `system-stack`: link, Wi-Fi, IP and routes, DNS, TCP, TLS, HTTP, the provider path and the physical layers that netdiag does not probe. Each fault of netdiag refers to the layer ids. Thus a diagnosed fault maps to the parts of a stack that it touches. `packages/netdiag/src/diagnosis/layers.test.ts` compares the layer of each fault with the list `NETWORK_LAYERS` of `system-stack`. |
| ND-20 | The detection floor of a path loss | done | P2 | M | diagnosis | ND-18 | A sweep of the share, the link type, the direction and the address family gives the smallest loss that one check names. The floor is 10 % or less in the two directions, and 10 % to 15 % in one direction. A wired host with IPv4 only and a loss of 50 % in one direction is a little under the limit, because a fast DNS answer is a sign against it. The misses of the gate were on hosts with one address, because they get half the echo requests. The README of netdiag states the floor. The file `bars/loss-floor.json` has the points, and a test holds them. A lower floor needs more probes after a first lost request, in step 6 of ND-17. |
| ND-21 | The command keeps the history of the good checks | done | P2 | S | cli | ND-18, ND-26 | `netdiag check` keeps the root of each host of a good check in the data folder of the user, and compares the next check with it. A file of the history holds only keyed hashes, and its name is a keyed hash of the host and the port. Tests show that the files hold no raw value, and that no interception of the simulated world is a good check. `--no-history` turns it off. |
| ND-22 | The sim gives the degree of each fault | done | P2 | S | ground truth | ND-18 | The sim gives the degree of `interface.down`, `gateway.down`, `resolver.down`, `resolver.failing`, `host.down` and `filter.drop`. Thus it scores the actions of these cases against the degree of the fault. A test holds that each option of a fault with degrees gives its degree, or a reason in `DEGREE_REASONS`. |
| ND-23 | A probe of the logs of Certificate Transparency | done | P2 | M | probes | ND-18 | With no history of a good check, a healthy host with a private root has the facts of an interception at a remote hop. This is the known gap `none/private-root` of the sim. A name with public certificates in the logs and a private root at the check is an interception. The query sends the name to a log service, so the probe needs a grant of the user: `--cert-logs`. In half of the cases of the sim, the user permits the lookup. These cases are out of the gap, and the limits of the false actions hold them. With no permission, the gap stays. A site with a private root that also has a public certificate stays a limit: the logs then tell of an interception. |
| ND-24 | The sim rotates the root of each host on its own | done | P2 | S | ground truth | ND-18 | A history of the sim can have a new root at each host, at the target only, or at the reference only. The healthy cells visit each healthy case one time for each rotation. The gate holds the false actions of each cell and the harm of all rotated cases. The mix does not close the gap `none/private-root`: an old root of the target gives the facts of its twin. A case with a new root at the reference only is outside the gap. |
| ND-25 | The gate reads the counts of the gaps from the base branch | done | P2 | S | ground truth | ND-18 | The counts of the known gaps have a file of their own, `packages/lab/bars/gap-counts.json`. With `--base`, the sim command reads the counts from the base branch. A raise is a problem, unless the branch changes only this file. `--write` can only lower a count. The workflow gives the base. |
| ND-26 | The home of the key of the history | done | P2 | S | cli | ND-18 | The key of the history is a file of 32 random bytes in the data folder of the user, outside each repository. The first check makes it with the mode 0600. On Windows, the command gives the file an access list with the user only, before it writes the bytes. The key is not in a record, a report or a log. Next: the module `private-file.ts` moves to `@mark1russell7/files`, the home of the functions for files. |
| ND-27 | A new seed set at each refit | done | P2 | S | ground truth | ND-18 | With `--fresh`, the sim command also visits five seeds that come from the id of the commit. A test holds that no fit, limit or gate reads them. The gate holds the harm, the false actions and the rotations with the same limits. A class under its limit of the correct low end fails when a permutation test also shows fewer correct actions than on the gate seeds. Without this test, 2 of 10 trial sets fail by chance. |
