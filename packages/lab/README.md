# @netdiag/lab

The labs of netdiag: the simulated world, the loopback lab, the kernel lab and the network lab. Each case of a lab makes one network fault with real servers. The simulated world makes it in a model. The lab diagnoses each case and scores the diagnosis against the true fault. This package is private.

## The loopback lab

### The world of a case

| Host | Address in CI | What it does |
| --- | --- | --- |
| Resolver | `203.0.113.53` | It answers from the zone of the case, keeps silent, answers `SERVFAIL`, or is absent. It can also fail for the zone of the target only. |
| Target | `203.0.113.10` | `www.shop-lab.net` on HTTPS. The case can close its port, change its certificate, slow it or make it fail. It can also accept a connection and send nothing, limit the client, or redirect a URL to itself. |
| Reference | `203.0.113.20` | `www.ref-lab.org` on HTTPS, a second site for the comparison. |
| Captive portal | `192.168.250.80` | It gets each name in the portal case, with a self-signed certificate. |

- The range `203.0.113.0/24` is a documentation range. The readers see it as public, so the lab hosts stand for hosts on the internet.
- The probes count the lab root as a public root (the option `publicRoots`). The root of the TLS proxy is a root that the user trusts (the option `roots`).
- `netem` adds 10 ms to each packet on `lo` in CI. Thus the ratios of the times are the ratios of a real path.
- Each visit reads the link of the computer first, as `netdiag check` does. Without the link, a resolver with no DNS service and a down interface give the same evidence.

### The signs of a case

Each case has signs: the values of the evidence that its fault causes. A result with no sign did not make the fault. It gives no read, not a record. The command then ends with the exit code 2.

A random fault does not show each sign in each visit. For example, a loss of 20 % keeps 19 or 20 of 20 pings in 7 of 100 visits. So the case loop visits a case again when the evidence does not show each sign, 3 times or fewer (`LAB_VISITS`). A visit with a problem of a probe gets no new visit. The field `visits` of each run tells the count, and the summary counts the runs with more than one visit.

A group of signs (`anyOf`) is for a fault with more than one form. The evidence shows the group when it shows one sign of the group.

### How to start it

In CI, the workflow `lab.yml` adds the addresses and the delay. Then it starts 5 rounds:

```sh
node packages/lab/src/main.ts --hosts ci --rounds 5 --out lab-out
```

On a computer with no set-up, `--hosts local` uses addresses of `127.0.0.0/8`. The readers see these addresses as private, so a local lab examines the mechanics of the lab, not its accuracy.

The command writes `runs.ndjson`, `records.ndjson`, `score.json` and `summary.md`. With `--bars <file>`, it also writes `gate.json`, and a failed gate gives the exit code 1.

The summary tells the largest distance of an alike cause and the smallest distance of another cause. A cause in the band around the alike bound is a problem, and the exit code is then 2. Refer to `bandProblems` of netdiag.

### The sample reports of the site

The command `samples-main.ts` starts the world of each loopback case. Then it starts `netdiag check` in the world, as a user does:

```sh
node packages/lab/src/samples-main.ts --hosts ci --commit <sha> --out lab-out/samples.json
```

The file has the format `netdiag-samples/1`: the id, the true fault and the report of each case. `readSamples` of the entry `@netdiag/lab/samples` reads it. The site shows the samples in its demo 4, from `packages/site/src/samples.json`. A case that gives no report gives the exit code 2.

The where cases of the kernel lab give a second file of samples, `packages/site/src/where-samples.json`. The section "The where cases" tells how the job `where` writes it.

## The kernel lab

The kernel lab makes the faults of the path with real kernels in Docker. It uses the harness of `mark1russell7/systems` (`@mark1russell7/harness`). It needs Docker, so only CI starts it.

### The world of a round

Each round starts one world. Each case adds its fault to the world, starts the agent, and removes the fault.

| Host | Image | What it does |
| --- | --- | --- |
| Client | The netdiag image | The agent (`src/kernel/agent.ts`) visits the target and writes one JSON line for each fact. |
| Router `gw` | The router of the harness | It joins the network of the client to the network of the target. Its address on the network of the client is the gateway of the visit. |
| Target | The stock Node image | `www.shop.test` on HTTPS, from `src/kernel/https.ts`. |
| Reference | The netdiag image | `www.ref.test` on HTTPS, a second site for the comparison. |
| Resolver | The netdiag image | It answers the two names from a fixed zone (`src/kernel/resolver.ts`). |

- The netdiag image is `kernel/Dockerfile`: Node 24 on a base pinned by digest, with `ping`, `arping`, `mtr`, `traceroute`, `ip` and `iw`.
- The agent probes only the three lab hosts and the gateway. Its scope grants each of these addresses as a `/32` range.
- The visit first reads the link of the client to the gateway. At the end, it pings the gateway.
- The agent starts `ping` through `commandHost` of netdiag and `runCommand` of `@procedures/shell`, with a list of arguments and no shell.

### The cases

| Case | Fault |
| --- | --- |
| `none` | No fault. |
| `filter.drop` | The harness drops each packet of the target. The client gets no answer, as from a host that is down behind a silent router. The degree `all` of `filter.drop` and the degree `silent` of `host.down` have the same predictions. Thus each record gets `host.down` as `alike`. |
| `filter.icmp` | The target ignores each echo request (`net.ipv4.icmp_echo_ignore_all`). |
| `path.loss` | `netem` drops 20% of the packets of the target. |
| `path.mtu` | The router drops each TCP packet above 1200 bytes toward the two servers. |
| `host.down` | The router answers each packet to the target with an ICMP host unreachable. |
| `filter.reset` | The target lets each SYN pass, and resets each later segment from the client. The connect or the TLS handshake gets the reset. |
| `gateway.down` | The router drops each packet, and the link of the client stays up. |

### The host cases

The host cases make the faults of the client computer and of its local network. `HOST_CASES` of `src/kernel/hosts.ts` has them. Each case takes its topology and its faults from `HOST_TOPOLOGIES` of the harness. The lab has no copy of them.

| Case | True cause | Topology | Fault |
| --- | --- | --- | --- |
| `host.none` | `none` | `address` | No fault. Two more hosts are on the network of the client. |
| `interface.down` | `interface.down` | `link` | The interface of the client is down. |
| `address.conflict` | `address.conflict` | `address` | A second computer has the address of the client. |
| `resolver.slow` | `resolver.slow` | `resolver` | Each answer of the resolver comes late. |
| `resolver.down` | `resolver.down` | `resolver` | The resolver gives no answer, and the gateway does. |
| `dhcp.none` | `dhcp.none` | `lease` | The DHCP server gives no address. |
| `ipv6.no-route` | `ipv6.broken` | `ipv6` | The client has an IPv6 address and no route. |
| `ipv6.false-router` | `ipv6.broken` | `ipv6` | A false router takes the IPv6 packets. |
| `clock.in-dates` | `clock.wrong` | `clock` | The clock is wrong, and each certificate is in its dates. |
| `clock.out-of-dates` | `clock.wrong` | `clock` | The clock is wrong, and each certificate is out of its dates. |
| `radio.none` | `none` | `radio` | No fault. The client has a strong signal and a free channel. |
| `wifi.weak` | `wifi.weak` | `radio` | The signal of the access point is weak. |
| `wifi.busy` | `wifi.busy` | `radio` | Other stations use the channel most of the time. |
| `wifi.refused` | `wifi.refused` | `radio` | The passphrase of the client is wrong. A second link stays up. |

- Each round starts one world for each topology, and one more for the certificates of a year. The host cases run at the same time as the other cases, in their own networks.
- The harness reads back the outcome of each fault, or it throws. Thus a host case has no signs. A probe that does not see the fault gives a miss, and not a case with no read.
- The radios are virtual, from the kernel module `mac80211_hwsim`. When the kernel does not have it, the Wi-Fi cases have no read and the exit code is 2.
- The supplicant of the client runs in a container of the harness, not in the client. The lab reads its networks there, and the agent gives them to the probe as the output of `wpa_cli`.
- The file `hosts.ndjson` of the outputs has the facts of each host case.
- The gate of the host signs holds each class to the probe that finds it. A run is a hit only when the diagnosis names the class and that probe gave its sign. Without this gate, `interface.down` stays green with no read of the link, because the other facts also name it.
- The file `bars/hosts.visits.ndjson` is the file `hosts.ndjson` of the CI run [52717438945](https://github.com/metrograph-labs/netdiag/actions/runs/52717438945), with no change. A unit test diagnoses them again. It switches off the probe of each class in turn, and the gate must then be red for that class.

### How to start the kernel lab

In CI, the workflow `lab-kernel.yml` starts 5 rounds:

```sh
node packages/lab/src/kernel/main.ts --rounds 5 --out lab-kernel-out
```

The outputs, the option `--bars` and the exit codes are the same as the outputs of the loopback lab.

### The where cases

The where cases examine `lossStart` of netdiag: the part of a path where a loss starts (ND-15). The job `where` of `lab-kernel.yml` starts them in their own worlds.

| Case | Fault | The part that `lossStart` must give |
| --- | --- | --- |
| `loss.last-link` | `netem` drops 30% of the packets of the target. | After the router: the target only. |
| `loss.first-link` | `netem` drops 30% of the packets that the router sends to the client. | The full path, from the first link. |
| `none` | No fault. | No part, because the path has no loss. |

- The agent visits the address of the target, with no reference host and no ping. It starts 60 cycles of `mtr` (`WHERE_CYCLES`).
- The agent also looks up the owner and the origin AS of each hop, as `netdiag check --owners` does.
- A run has a read only when each probe ended and the visit has one report of `mtr` that reached the target.
- With a loss of 30% and 60 cycles, `lossStart` misses the start after the router in approximately 2 of 10000 runs.
- On the first link, it puts a false start after the router in approximately 5 of 1000 runs.
- The recall of a case is the part of its reads with a hit. `whereRecalls` gives the recalls in the form that `labBars` and `labGate` of netdiag read.
- The bars of the cases are in `bars/where.json`. They come from 5 runs in CI, as the bars of the gate do.
- Until a dispatch gives this file, the job `where` has no gate. A file with no bar for a case stops the command.

#### The looks of the where gate

With 5 reads, one miss puts a case below its bar of 0.565. A clean lab with a hit rate of 95% then fails in 54% of its runs. Thus a case below its bar gets more reads before the gate decides.

- The gate looks at each case after 5, 10, 15 and 20 reads. The case passes at the first look with its bar.
- The needs are 5 of 5, 9 of 10, 13 of 15 and 16 of 20 hits. A case with no way to a later need fails at once.
- `lookPlans` of `src/looks.ts` computes the looks from the bars. The gate then fails a clean run in less than 1% of the runs.
- The rates are exact, not simulated. They use a hit rate of 95% (`CLEAN_RATE`) and independent reads.
- A broken case with a hit rate of 50% passes in 4.0% of the runs. With one look, it was 3.1%.
- A run with no read stops the looks, and the command fails. More reads do not make such a run pass.

The file `bars/where-log.json` has each change of this gate. An entry has the looks, the counts of the past CI runs, and two false-fail rates:

| Change | Reads at each look | At a hit rate of 95% | At the hit rates of 284 past runs |
| --- | --- | ---: | ---: |
| 2026-11-19 | 5 | 53.67% | 0.70% (2 runs failed) |
| 2026-12-22 | 5, 10, 15, 20 | 0.56% | less than 0.01% |

A test computes the rates of each entry again. When you change the bars or the looks, add an entry to the log.

```sh
node packages/lab/src/kernel/where-main.ts --rounds 5 --out lab-where-out --bars packages/lab/bars/where.json
```

The command writes `where.ndjson`, `score.json`, `samples.json` and `summary.md`, and `gate.json` with `--bars`. The file `gate.json` has the plan of the looks in the field `plans`. The field `score` of `score.json` has the recalls of the first look, so `bars-main.ts` reads the file. The exit code is 2 when a run has no read, and 1 when the gate fails. Each other result gives 0.

#### The samples of the where cases

The file `samples.json` has the format `netdiag-samples/1`. It has the report of the first read of each where case.

- `reportOf` of the CLI makes each report from the steps of the visit. `checkPlanOf` gives the plan of the check from the plan of the agent.
- The true fault of the two loss cases is `path.loss`. The true fault of the control is `none`.
- The commit of the file is the head of the pull request, else `GITHUB_SHA`. The option `--commit` sets it.
- The command reads the file with `readSamples`. A file with problems gives the exit code 2.
- The site keeps the file of one CI run as `packages/site/src/where-samples.json`. Copy the file from the artifact `lab-where-<sha>-1` of the run.

#### The lookups that cannot leave the lab

The lookups of the owners and the origins send no packet out of the lab.

- The agent image has no `netdiag-cli`, so the agent has no RDAP client and no TXT client of its own.
- The RDAP port of the agent (`refuseRdap`) refuses each request. The TXT port (`refuseTxt`) refuses each query.
- Each hop of the lab has a private address. Thus each lookup gives the outcome `special`, and the probes do not use the ports.
- The plan grants the hosts of RDAP and the zones of Team Cymru by name, as `planCheck` of the CLI does. `lookupGrants` of netdiag gives the grants to the lab and to the CLI.

## The network lab

The network lab makes the faults on a network of three routers, and it opens that network on two layers of the lab:

| Layer | The network | The opener |
| --- | --- | --- |
| E2 | The pods of a kind cluster | `openKindNetwork` of `@mark1russell7/kind` |
| E3 | Containers under containerlab | `openNetworkLab` of `@mark1russell7/harness` |

The two openers give the same lab, so the two layers have one list of cases: `NETWORK_CASES` of `src/network/cases.ts`.

- The client is behind the router `r1`. The target, the reference host and two resolvers are behind the router `r3`.
- Each host starts a program of the kernel lab from the netdiag image. The agent in the client is also the agent of the kernel lab.
- Some cases make their fault in the network, with the injector of the harness.
- The other cases ask for a name with a fault of its own. For example, the target replies to one name with the status 503.
- After each case, the lab removes each change that it made. After a change that stays, the rest of the round gives no read.

A command starts the lab. It needs Docker, and the layer E3 also needs containerlab and `sudo`:

```sh
node packages/lab/src/network/main.ts --layer E3 --rounds 5 --out lab-network-out
```

The outputs, the option `--bars` and the exit codes are the same as those of the kernel lab. No run in CI gave the bars of these layers yet, so each of their cells is still a gap. The workflow of the lab is the patch `notes/network-lab.workflow.patch`. Five runs of it give the files `bars/network-e2.json` and `bars/network-e3.json`.

## The bars of the gate

The bar of each hypothesis comes from 5 or more runs of one lab in CI. Each run is one job on its own runner.

1. Start the workflow `lab.yml` or `lab-kernel.yml` with the input `runs` set to `[1,2,3,4,5]` and the input `bars` set to `true`.
2. The matrix of the job `lab` starts one job for each run. Each job uploads its outputs as `<lab>-<commit>-<run>`.
3. The job `bars` reads the file `score.json` of each run. `labBars` of netdiag gives the bars.
4. The job writes the table of the bars in the summary of the run, and uploads the file of the bars.

The command of the job `bars`:

```sh
node packages/lab/src/bars-main.ts --out bars-out/kernel.json runs/*
```

- Each argument is the folder of one run, or its file `score.json`.
- A run with a case with no read gives no bars. The exit code is then 2.
- The options `--k` and `--minimum` set the number of standard deviations (2) and the fewest runs (5).
- The option `--title` sets the heading of the table. The job `bars` also gives `where.json` from the runs of the job `where`.

### The bars in the repository

The files `bars/loopback.json` and `bars/kernel.json` keep the bars of the two labs. The file `bars/guest.json` keeps the bars of the kernel lab in the guest of a VM (layer E4). Each file comes from 5 runs in CI.

The bars of the kernel lab come from 5 runs of one pull request. The file `bars/kernel.runs.json` keeps the run, the commit and the counts of each class:

- [52705803227](https://github.com/metrograph-labs/netdiag/actions/runs/52705803227)
- [52709996210](https://github.com/metrograph-labs/netdiag/actions/runs/52709996210)
- [52717438945](https://github.com/metrograph-labs/netdiag/actions/runs/52717438945)
- [52723720214](https://github.com/metrograph-labs/netdiag/actions/runs/52723720214)
- [52728508787](https://github.com/metrograph-labs/netdiag/actions/runs/52728508787)

Each class had a hit in each read, so the bar of 5 reads is 0.565 and the bar of 10 reads is 0.722. The first two runs have 10 reads of `none`, and the other runs have 15. The spread of these lower ends puts the bar of `none` at 0.641. The first two runs also used earlier concentrations of the repeats, with the same catalog version.

The bars of the guest come from the job `e4` of 5 runs on `main`. The file `bars/guest.runs.json` also keeps the kernel of each guest:

- [52752104187](https://github.com/metrograph-labs/netdiag/actions/runs/52752104187)
- [52760841908](https://github.com/metrograph-labs/netdiag/actions/runs/52760841908)
- [52865930173](https://github.com/metrograph-labs/netdiag/actions/runs/52865930173)
- [52877813398](https://github.com/metrograph-labs/netdiag/actions/runs/52877813398)
- [52923706072](https://github.com/metrograph-labs/netdiag/actions/runs/52923706072)

The job `e4` gives no file. A run of 5 rounds with `--no-hosts` and no `--bars` reads `bars/guest.json` itself. Thus a recall below its bar fails the job.

The bars of the loopback lab come from 5 runs of the check of one pull request, all with catalog 18. The file `bars/loopback.runs.json` keeps the run, the head commit and the counts of each class:

- [53097090319](https://github.com/metrograph-labs/netdiag/actions/runs/53097090319)
- [53097937750](https://github.com/metrograph-labs/netdiag/actions/runs/53097937750)
- [53105570009](https://github.com/metrograph-labs/netdiag/actions/runs/53105570009)
- [53107493625](https://github.com/metrograph-labs/netdiag/actions/runs/53107493625)
- [53110471975](https://github.com/metrograph-labs/netdiag/actions/runs/53110471975)

A test computes the bars of each lab again from these counts. It fails when the file of the bars has a different value. The bars stay valid when the version of the catalog goes up, because each lab job then compares the new catalog with them.

The field `alike` counts the hits where the first cause is a different cause with the same facts. For `resolver.down` it is 5 of 10 in each run. The loopback lab has no gateway, so a silent resolver and a silent gateway give the same facts there. The score then accepts the two causes, and the bar of 0.722 holds that rule. The kernel lab has a gateway, and its case `resolver.down` tells the two apart.

- The jobs of the loopback lab and of the kernel lab pass their file with `--bars`. A recall below its bar fails the job, and thus the pull request.
- The job `e4` starts on a push to `main`, and it is not in the check of a pull request. Thus a lost read on E4 shows only after the merge. The patch `notes/e4-gate.workflow.patch` puts the job into that check. It also starts the loopback lab in the guest, for the next bars of E4. A maintainer applies it.
- The bars hold for 5 rounds. A job with a different number of rounds gets no file, and thus no gate.
- The where gate gives a case below its bar more rounds. The gates of the two labs have one look only.
- To change the bars, start a new dispatch with `bars` set to `true`. Then commit its files in a pull request.
- The bars can also come from 5 runs of the check with one catalog. `src/record-main.ts` reads their job logs and writes `bars/loopback.runs.json`, `bars/kernel.runs.json` or `bars/guest.runs.json`. New bars always need this file.

### The gate of the actions

The loopback lab and the kernel lab also give the action of a service for each read. `labActions` of `src/actions.ts` takes the action of `STANDARD_POLICY`, and compares it with the action of the rule of the fault. The command writes `actions.json`, and a failed gate gives the exit code 1.

- The bar of the correct actions of a class is the bar of its diagnoses. Thus the gate fails when the policy takes a wrong action from a correct diagnosis.
- The harmful actions of each class must agree with the limit of 5 %. An exact binomial test with the correction of Holm decides that, with and without `--bars`.
- A case names the reach and the degree of its fault only when the action of its class changes with them.
- `KERNEL_OPEN_ACTIONS` has `path.loss`: its loss of 20 % is near the border of 22.5 %, where the action changes. The gate holds only the harm of this class.
- `HOST_OPEN_ACTIONS` gives the host classes with an open action, with the reason.
- The where cases have no gate of the actions. They score the place where a loss starts, not a cause.

## The coverage of the fault classes

The coverage query tells which fault classes of the catalog have a case in which world, on each layer of the lab (ND-17). A gap is not a pass.

- `coverage` of `src/coverage.ts` joins the classes of the catalog with the cases of each world. It imports no `node:` module itself, but its ladder imports the harness.
- `labWorlds` of `src/worlds.ts` gives the worlds of today: the simulated world, the loopback lab, the kernel lab and the network lab on E2 and E3. The kernel lab also gives its host cases, its where cases and its runs in the guest of a VM. The function reads the bars of each world from `bars/`.
- A world is data: its layer, its cases, the bars of its gate, its traits, and the thing that its gate holds. A new world is one more entry.
- The catalog of netdiag gives the layer of each fault class. `STANDARD_CLASS_NEEDS` gives the traits that a world needs for a case of a class. The fault grammar gives them.

`HOME_ORDER` of `src/home.ts` gives the order of the classes with no bar on E1, by the chance that a person meets them. Each of them has the step that it waits for: a dispatch, the harness, or a fact of netdiag. `homeProblems` tells a class of the catalog with no bar and no reason. The requests to the harness are in `notes/harness-requests-e1.md`.

The query gives a row for each class. The row has the layer of the class, and a cell for each world. A cell has the ids of the cases of the class, and tells if the world has a bar for it. The query also gives the gaps as data:

| Gap | What it tells |
| --- | --- |
| `noCase` | A class with no case in any world. The gap names the traits that the class needs, and the worlds that have them. |
| `noBar` | A class with a case and no bar in any world. |
| `layers` | A layer of `LAYERS` with no case of a class. |

A case of a class that needs a trait counts only in a world with that trait. For example, a case of `ipv6.broken` needs a world with IPv6. The simulated world and the host cases have IPv6. The field `problems` tells each case that does not count.

### The ladder: each class on each layer

Each fault class must have a test on each layer E0 to E6 of the lab. The work of ND-17 ends only at zero gaps. The layers come from the table of [the plan S7](https://github.com/metrograph-labs/systems/blob/main/docs/S7.md#the-layers). Their ids are `LAYERS` of `@mark1russell7/harness`.

The states come from `rigMatrix` of `@mark1russell7/rigor-testkit/rigs`. `ladderMap` gives the ladder as a rig map with the dimensions `class` and `layer`:

- A class needs its traits. A layer gives each trait of a world, but not the traits of its limits.
- Each world is a built rig at its layer, with the classes of its cases. The rig is gated when the world has a bar for the classes.
- The classes of a world with no bar are a second rig, for example `where/no-bar`. That rig is not gated.
- The cases, the bars and the fault atlas stay in this package.

The field `ladder` of the result has one cell for each class and each layer. The simulated world is on E0. The network lab is on E2 and E3. The kernel lab in the guest of a VM is on E4. The other worlds of today are on E1. A cell has one of these states:

| State | Mark | What it tells |
| --- | --- | --- |
| `covered` | ✓ | A world of the layer has a case of the class, and a bar above 0 for it. |
| `no-bar` | ◐ | A world of the layer has a case of the class, and no bar above 0. This is a gap. |
| `gap` | ○ | No world of the layer has a case of the class. |
| `no-class` | ◌ | The fault grammar proposes the class, and the catalog does not have it. This is a gap. |
| `impossible` | ⊘ | The class needs a trait that the layer cannot ever have. The cell gives the reason and the source. |

The ladder also has a row for each class that the fault grammar gives and the catalog does not have. The grammar gives the needs of a proposal. For example, `path.leak` needs `routing`. Each row names the options of the grammar that give its class.

### The impossible rule

A cell is impossible only by a query. Nobody marks a cell by hand.

- `LAYER_FACTS` of the entry `@mark1russell7/harness/layers` gives the name, the proofs, the limits, the tools and the state of each layer, from S7. The lab keeps no copy.
- `LAYER_STATE_TEXT` gives the text of each state for the site. The text of `waiting` names no person.
- `LAYER_LIMITS` gives the traits that each layer cannot have. Each limit is an item of the column "What it cannot prove" of S7, with its row as the source.
- A cell is impossible when its class needs a trait of a limit of its layer. `rigMatrix` gives such a square the state `infeasible`.
- The field `missing` of the square names these traits. The cell gives the limits of its layer for them.
- When nobody verified a limit, the cell stays a gap. For example, Wi-Fi is not impossible on E1 to E3, because `mac80211_hwsim` can possibly make a Wi-Fi link.
- E0 and E6 have no limit. Today one cell is impossible: `link.duplex` on E4, because a VM has no physical NIC.

<!-- limits:start. The command `pnpm --filter @netdiag/lab roadmap` writes this part. Do not edit it. -->

| Layer | The traits that it cannot have |
| --- | --- |
| E1 | `kernel`, `clock`, `power` |
| E2 | `kernel`, `power` |
| E3 | `kernel`, `forwarding` |
| E4 | `nic`, `zones` |
| E5 | `forwarding` |

<!-- limits:end -->

### The gate of the coverage

The file `bars/coverage.json` keeps the counts of the ladder: `gaps`, `classGaps`, `proposalGaps`, `cells`, `covered` and `impossible`. Its field `note` tells the reason of the last change.

- A unit test of `src/coverage.test.ts` fails when the query gives other counts. Thus the job `ci / checks` stops a rise of the gaps.
- After a change that closes a gap, write the new counts in the file. Tell the reason in `note`.

### The files of the roadmap and of the site

The part "The coverage of the fault classes" of `docs/ROADMAP.md` is the rendering of the query. It is between two marker lines. The file `packages/site/src/coverage.json` is the ladder for the demo of the site.

```sh
pnpm --filter @netdiag/lab roadmap
pnpm --filter @netdiag/lab roadmap --check
```

- The command writes the ladder, the tables of the fault atlas and the table of the fault grammar, each between its marker lines. It also writes `coverage.json` of the site, and the table of the limits of each layer in this file.
- The site reads the JSON file and does not import the query, because the harness imports `node:` modules.
- With `--check`, it writes nothing. The exit code is then 1 when a file is not current.
- A unit test of `src/coverage.test.ts` fails when a file is not current. Thus the job `ci / checks` holds the files.
- After a change of a case, a bar, the catalog, the atlas or the grammar, start the command. Commit the files with the change.

## The fault atlas

The fault atlas is a list of the faults of real networks, with their sources (ND-17). It is data: `FAULT_ATLAS` of `src/atlas.ts`.

Each entry has these fields:

| Field | What it tells |
| --- | --- |
| `id` and `layer` | The name of the fault, and its layer of `LAYERS`. |
| `hypothesis` | The fault class of the catalog that names the fault, or `null`. |
| `proposal` | For a fault with no class: the class that the atlas proposes for the catalog. |
| `signs` | The signs of the fault that a probe can see. |
| `world` | The world that can make the fault for a case: `loopback`, `kernel`, `containerlab` or `vm`. |
| `term` | The fault as a term of the fault grammar. The term gives the class and the traits that a world needs for a case of the entry. |
| `sources` | An RFC with its number and section, or a public incident report with its address. |

Each source was read before it was cited. The atlas has only the faults with a source that was read. Thus it has no duplex mismatch and no VLAN mismatch today.

### The atlas in the coverage query

Give the atlas to `coverage` with the field `atlas`. The result then has the field `atlas`:

- A row for each entry, with its state: `covered`, `no-bar`, `no-case` or `no-class`.
- An entry with no class is a gap of the catalog. The field `proposals` gives each proposed class with its entries.
- An entry of a class with no case is a gap of the labs. An entry counts only the cases of a world with the traits that its term needs.
- The counts of the states, for each layer and for each world.

The field `problems` also tells the problems of the atlas. Examples are a class that is not in the catalog, an entry with no source and a class of the catalog with no entry. A term that does not give the class of its entry is also a problem.

The section "The fault atlas" of `docs/ROADMAP.md` has the tables of the gaps by layer and by world. The command `pnpm --filter @netdiag/lab roadmap` writes them.

To add a fault, add an entry to `FAULT_ATLAS`, then start the command. A unit test of `src/atlas.test.ts` holds the gap counts of today.

## The fault grammar

The fault grammar gives each fault as a term (ND-17). It is data: `FAULT_GRAMMAR` of `src/grammar.ts`, a space of `@mark1russell7/strategy-space`.

A term has two stages: `fault` and the optional stage `second`. The choice of a stage is an option of the grammar, with its params:

| Part | What it tells |
| --- | --- |
| Option | A layer of `LAYERS` and a mode of `FAULT_MODES`, for example `path/loss`. |
| `place` | The part of the network with the fault, from `FAULT_PLACES`: `host`, `gateway`, `transit` and others. |
| Severity | The numeric params of the option, for example the rate of the loss or the size of the MTU. |
| Kind | The enum params of the option, for example the address family or the kind of a filter. |
| `second` | A second fault. A rule of `PAIR_RULES` gives a class to some pairs. For example, a small MTU and a filter of the ICMP message give `path.mtu`. |

- The rules of an option give the class of a fault. The first rule that matches the values gives the class.
- Each pair of a layer and a mode is an option, an alias of an option, or a reason in `GRAMMAR_REASONS`. `pairDecision` gives it.
- `GRAMMAR_CLASSES` gives each class with its layer, its options and its needs. A class needs each trait that each of its terms needs.
- `termClasses` and `termNeeds` give the classes and the needs of a term. `termProblems` gives the breaks of a term.
- `sampleTerms` gives a seeded sample of terms. `grammarCounts` counts the options, the aliases, the reasons and the terms.
- `grammarProblems` tells the problems of the grammar. A unit test of `src/grammar.test.ts` holds an empty list.

Each class of the catalog and each entry of the atlas is a class of the grammar. A test fails when an atlas term does not give the class of its entry. Thus the atlas checks that the grammar misses no real fault.

The section "The fault grammar" of `docs/ROADMAP.md` has the table of the modes and the layers. The command `pnpm --filter @netdiag/lab roadmap` writes it.

## The simulated world

The simulated world is the layer E0 of the ladder (ND-17). It is a model of a network in memory. Each case is one visit of netdiag on the model.

- `visitSim` of `src/sim/world.ts` starts the real `visitTarget` of netdiag. The tools and the probes of the model replace the real ones.
- `SimNetwork` of `src/sim/network.ts` is the model. It has the hops from the client to each end, the faults of a term at their places, and a seeded random source.
- The tools of `src/sim/tools.ts` give the output of `ping` and `iw`. The real readers of netdiag read that output.
- The probes of `src/sim/probes.ts` give the DNS, TCP, TLS and HTTP outcomes, with the error codes of Node.js and Linux.
- The visit uses `fakeClock` of `@mark1russell7/algebra/clock`. Thus a plan of 2,560 cases takes approximately 10 seconds, and it needs no lab.
- The visit starts no `mtr`. The model of `mtr` is a later step.

### The cases

`simCases` of `src/sim/cases.ts` gives the plan of one seed: 80 cases of each class of `SIM_CLASSES`. With 80 cases and no miss, the lower end of the Wilson interval is 0.954. With 12 cases, it was 0.757, and a class with 70 % hits got no bar.

- `SIM_CLASSES` has each class of the catalog that a fault of the grammar gives, and `none`. No fault gives the class `unknown`.
- For each class, `enumerateSpace` of strategy-space draws terms of the fault grammar. A term of a case has its class as its only class.
- A term that needs Wi-Fi gets a Wi-Fi client. A term that needs IPv6 gets IPv6. The other cases get a seeded medium and a seeded IPv6.
- The terms of `none` have no fault, or one fault that gives no class alone. An example is a small MTU with no filter of ICMP.

The bands of `SIM_BANDS` keep each fault in the range that a visit can detect. Each band tells its reason. For example, a visit sends 20 pings. A loss below 13.9 % in one direction gives no lost ping in 1 of 20 visits. A fault out of its band is a limit of the visit, not a miss of the diagnosis.

### The bars of the simulated world

The file `bars/sim.json` keeps the bars of the simulated world. `labBars` gives them from the scores of the seeds 1 to 5.

```sh
pnpm --filter @netdiag/lab sim [--out <folder>] [--write] [--base <commit>] [--fresh <commit>]
```

- The command prints the hits of each class, the hits of each option at each place, and the bands.
- The command also prints the alike band of the records of all seeds. A cause in the band around the alike bound is a problem of the runs.
- Without `--write`, the exit code is 1 when `bars/sim.json` does not have the bars of the runs.
- The unit test `src/sim/sim-bars.test.ts` does the same check, and `src/sim/sim.test.ts` holds the fitted values. Thus the job `ci / checks` stops a fall of a bar.
- To change the bars, start the command with `--write`. Tell the reason in the pull request.
- The workflow `sim.yml` starts the command with `--write` on each pull request. Its summary gives the diff of each file of the bars, and its artifact has the files.
- With `--out`, the command also writes `summary.md` and the outcome of each case into the folder. Each outcome has the number of its visits.

With `--write`, a new class gets its first limit of the correct actions in `bars/action-limits.json`, from the five seed sets of the file. The command changes no limit of another class.

The gate has three more limits:

- **The histories.** An authority moves one host at a time to a new root. Thus a history can have a new root at each host, at the target only, or at the reference only. The file `bars/histories.json` has the rates of each history. The gate visits each healthy case one time for each of these rotations, and it holds the false actions of each rotation.
- **The counts of the gaps.** The file `bars/gap-counts.json` has the count of the cases of each known gap. With `--base`, the command reads this file from the base branch. Thus a branch cannot raise a count for itself. A raise needs its own pull request that changes only this file, with the reason in the file.
- **The fresh seeds.** With `--fresh`, the command also visits five seeds that come from the id of a commit. No fit, no limit and no rule read them before. The gate holds the harm, the false actions and the rotations on them. A class under its limit of the correct actions is a problem when it also has fewer correct actions than on the gate seeds. A permutation test with the correction of Holm decides that.

A class with a bar above 0 is covered on E0. Each class has a bar above 0 today.

### Two faults at one time

A bar is from cases with one fault. `pairRuns` of `src/sim/pairs.ts` visits cases with two independent faults of different classes. The catalog has no hypothesis for two faults, so the score examines the ranking.

- The first cause must be one of the two faults. After the repair of that fault, the next check has one fault.
- The seeds 201 to 205 give 10 cases of each of the 435 pairs of classes. No bar and no fit uses these seeds.
- The first cause is correct in 4,296 of 4,350 cases. The first two causes are the two faults in 1,000 cases. One fault frequently hides the other.
- The file `bars/pairs.json` keeps the counts of each class and the weak pairs. The sim command writes it with `--write`.
- The gate fails when the low end of a class is under `PAIR_FOUND_LIMIT` (0.85), or when a count changes.
- Two pairs are the weakest, with 10 misses in 10 cases. The diagnosis reads `ipv6.broken` and `port.closed` as `host.down`. It reads `host.down` and `tls.proxy` as `server.stall`, because the proxy accepts the connection and then waits for a host that is down.

The world also has the logs of Certificate Transparency (`src/sim/logs.ts`). They have each name with a public certificate, and an interception does not change them. In half of the cases, the user permits the lookup of a name. A private root of such a case then has the feature `tls.logged`. With no permission and no history, the known gap `none/private-root` stays.

A silent visit is a visit where a fault passed each of its draws, for example a proxy that passed each request. The visit has no sign of the fault, so no diagnosis of the visit can name it.

- The world then visits the case again with a new seed, `SIM_VISITS` (10) times or fewer.
- A fault that is silent in each of these visits gives no read.
- The summary gives the silent visits of each class. A unit test holds their count, 20 of 12,800 today.

### The detection floor of a path loss

The cases of the plan have a band of shares, and the plan visits a silent fault again. A user makes one check. Thus a second command sweeps fixed shares, with one visit of each case:

```sh
pnpm --filter @netdiag/lab floor --write
```

The sweep has a cell for each medium, for a loss in the two directions or in one, and for three kinds of check. A check has addresses of the two families, or IPv4 only, or IPv4 only with 40 requests. Each cell has the same seeds. The command writes `bars/loss-floor.json`: the points and the floor of each cell. The test `floor.test.ts` makes the points at each floor again, so a change of the model shows in the file.

The gate missed 7 cases with a small share. Each was IPv4, and 6 of the 7 were on Wi-Fi. The sweep tells the cause: a host with one address gets half the requests. The medium has a small effect.

### The choice between a probe and an action

The gate of the policy gives the action after one visit. A service can also pay for one more probe before it acts. `chooseStep` of netdiag makes that choice from the price of a second of probes. A third command measures it:

```sh
pnpm --filter @netdiag/lab steps --write
```

The command writes `bars/steps.json`, with a row for each group of cases at each price. The test `steps.test.ts` makes the rows of the gate again.

- `plan` has 20 cases of each class, from a seed that no fit reads. It gives the probes of a usual visit.
- `path.loss` and `wifi.weak` have a loss in a band of 5 % on each side of a border, where the correct action changes.
- `private-root` has a private root and no history. Half of its cases are healthy sites, and half are interceptions. Only the certificate logs tell them apart.

These are the rows at the price of the gate, 0.01 for each second:

| Group | Correct, no probe | Correct, with probes | Harmful, no probe | Harmful, with probes | Cost, no probe | Cost and price, with probes |
| --- | --- | --- | --- | --- | --- | --- |
| `plan` | 621 of 640 | 627 of 640 | 0 | 0 | 0.03 | 0.026 |
| `private-root` | 100 of 200 | 200 of 200 | 0 | 0 | 0.5 | 0.058 |
| `path.loss` | 252 of 400 | 274 of 400 | 4 | 1 | 0.56 | 0.412 |
| `wifi.weak` | 231 of 400 | 237 of 400 | 10 | 11 | 0.898 | 0.973 |

- In the plan and after a private root, the probes pay for their price, with no harm. The certificate logs give the correct action in each case of a private root.
- At the border of `path.loss`, the probes pay for their price since the catalog has the six host faults. Before, the action with no probe had no harm here, and the probes did not pay.
- At the border of `wifi.weak`, the probes do not pay for their price. More echo requests confirm the share, and they do not move the case to one degree.
- The border of `wifi.weak` has harmful actions with and without probes. The model takes each degree as exact, so more requests make it too sure. Thus a service must not repeat a probe there. A continuous degree of the loss is the next step.

A price is a preference of the service: how many seconds are as bad as one useless action. No lab can measure it. The gate uses 0.01, the best price on a first set of cases. The rows come from other seeds.

### What the simulated world found

The simulated world gives each fault at each place of the grammar. The labs give only one place for each class. Thus the simulated world found these weak points of the catalog. Each is a later step of ND-17, with the bars as its measure.

The hits come from 5 seeds of 80 cases, thus 400 visits for each class.

| Class | Hits | The other answers | The cause |
| --- | --- | --- | --- |
| `path.loss` | 98 % | `none`, `resolver.down`, `resolver.slow` | Most of these visits lost 1 ping of 20, with each other value on time. A healthy path loses 1 ping of 20 in 8 of 100 visits, so one visit cannot tell them apart. One visit lost the `A` query of each name, and the `AAAA` answers hid the timeouts. Two visits lost pings to only one of two hosts. One loss of 58 % made both DNS queries time out, and read as a down resolver. |

Sixteen changes of ND-17 closed weak points. The first two are measures with 12 cases of each class, and the last fourteen with 80:

- A fault can have more than one reach. The diagnosis sums one variant for each reach. `path.loss`, `path.mtu`, `ipv6.broken` and `tls.proxy` have the reaches `shared` and `target`. `tls.proxy` went from 73 % to 100 %.
- When `ip.family` marks a family as broken, the facts of its addresses give only `ip.family`. Before, they also gave `tcp.connect` and `icmp.reply`, so the model counted one failure two times. `ipv6.broken` went from 72 % to 100 %.
- A loss does not slow a TCP connect: each SYN passes at once, or the client sends it again after 1 s. Thus `path.loss` expects `tcp.time` `short` or `retry`, not `long` or `retry`. `path.loss` went from 59 % to 68 %. The kernel lab read 5 of its 70 recorded loss cases as `server.slow`, and with the new rule it reads all 70 correctly.
- The DNS probe sends a query again after a loss, 3 times or fewer. The DNS of the simulated world does the same. `wifi.weak` went from 69 % to 85 %, and `path.loss` from 68 % to 79 %.
- The Wi-Fi probe also gives the list of the Wi-Fi interfaces. With no connected interface, the feature `wifi.state` is `none`, so `wifi.weak` is not the cause. `path.loss` went from 79 % to 88 %. Before, 42 wired cases read as `wifi.weak`, and 0 do so after the change.
- When an interface is down, the computer has no route, so c-ares cannot send the query and gives `ECONNREFUSED`. Thus `interface.down` expects the DNS values `unreachable` and `timeout`. `interface.down` went from 70 % to 100 %.
- Each miss of `path.mtu` was an IPv6 link with an MTU below 1280 bytes. RFC 8200 forbids it, but a tunnel with no fragmentation can make it. Before, the MTU search stopped when 1280 bytes failed. When 1280 bytes fail, the search tries a plain echo request of 104 bytes, and then finds the MTU below 1280. `path.mtu` went from 58 % to 100 %.
- A loss has two degrees, light and heavy. Under a heavy loss, DNS, TCP, TLS and HTTP time out together. Before, the model took each timeout as one more sign against a loss. A heavy loss read as a down resolver or a filter. `path.loss` went from 88 % to 97 %, and `wifi.weak` from 86 % to 98 %. The kernel lab reads all 70 recorded cases of each class correctly.
- A device of the network can give an HTTP status for an HTTPS site only as a TLS proxy that the clients trust. Thus an HTTP error at the gateway or at the provider comes from a proxy, not from the server. The new class `proxy.error` expects a private issuer and an error status. Before, the simulated world labeled these cases `server.error`, and 7 of them read as `tls.proxy`. `server.error` hits 392 of 400, and `proxy.error` hits 394 of 400. The loopback lab has a case of `proxy.error`: a TLS proxy that gives the status 502.
- The simulated world visits a case again after a silent visit. Before, each silent visit was a miss: `server.error` had 8, `proxy.error` 6 and `filter.reset` 4. The three classes went to 100 %, with no change of the model. The other classes did not change.
- A prediction gives the rest of its mass to the other values as the healthy distribution, with the floor for each value. Before, `name.missing` gave `servfail` the same 0.02 as a healthy answer. `resolver.failing` went from 99 % to 100 %. One case of `path.loss` at a near tie (0.57 to 0.43) went to `wifi.weak`.
- The loss to the gateway is the new feature `gateway.loss`. The new reach `upstream` changes each host past the gateway, but not the local features. `path.loss` has the reaches `shared`, `upstream` and `target`, with the shares 1, 1 and 2 of its prior. `wifi.weak` needs a connected Wi-Fi interface. `path.loss` went from 388 to 387 hits, and `wifi.weak` from 392 to 397. Before, 2 wired cases read as `wifi.weak`, and 0 do so after the change.
- A loss does the same to TCP and HTTP at each place where it starts. Thus `wifi.weak` and `path.loss` take the signs of a loss in `tcp.time` and `http.ttfb` from one place. Before, `wifi.weak` expected a slow connect. `path.loss` went from 387 to 393 hits of 400, and `wifi.weak` from 397 to 400.
- The signs of a loss come from the tries of each step. A step with k tries times out with the chance q^k, under the chance q of a loss of one exchange. A connect that sent its SYN again gives no `tls.ratio` and no `http.ttfb` (Karn's rule). Before, a slow first byte after a late connect read as a slow server. `path.loss` went from 393 to 394 hits of 400. On the seeds 6 to 10, which are not in the fit, it went from 390 to 394.
- Each mode of a fault is a degree with one expected value. A down resolver is silent or absent, and each query of a visit shows the same mode. Before, each query paid for the split of the strength between the two values. Thus 4 DNS timeouts with a gateway that answers read as `gateway.down` (0.62). They read as `resolver.down` (0.82) after the change.
- The degrees of a loss are a grid of the chance q of a loss of one exchange, from 0.05 to 0.9. The bins of `path.loss` follow the binomial distribution of 20 pings, with the new bin `most` for less than half of the replies. Before, a light loss gave 1 lost ping of 20 the chance 0.45, but no loss gives it a chance above 0.38.
- With the modes and the grid, `path.loss` went from 394 to 391 hits of 400, and to 392 on the seeds 6 to 10. The other 21 classes stay at 400. Three of the 5 new misses are near ties. In the other two, the evidence fits another cause better. The 3 new misses of the seeds 1 to 5 are all in seed 3, so the bar of `path.loss` went from 0.831 to 0.747. Step 6 sends more probes for these cases.
- Four faults of one service have a class: `zone.unreachable`, `server.stall`, `server.limit` and `http.redirect-loop`. Each of them hits 400 of 400. `zone.unreachable` and `resolver.failing` have the same sign, a DNS answer with `servfail`. Thus one case of `resolver.failing` reads as `zone.unreachable`. It hits 399 of 400, and its bar went from 0.954 to 0.913.
