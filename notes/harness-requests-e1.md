# Requests to the harness for the layer E1

The first seven requests of this file were for the host faults: a radio, the link of the client, a DHCP server, networks with IPv6, a clock for one process, one address on two computers, and a fault at a sibling host. `@mark1russell7/harness` 0.17.0 has all of them, as `HOST_TOPOLOGIES`. The host cases of the kernel lab use them. These requests came up in that work.

## 1. The control socket of the supplicant

- Class: `wifi.refused`.
- The supplicant of the client runs in the services container of the lab. `Lab` gives no access to it, so `wpa_cli` in the client has no socket.
- Today the lab of netdiag finds that container by its labels, and reads `wpa_cli list_networks` there. A change of the labels or of the container breaks that read.
- Step: a volume for the socket in the client, or a function of `Lab` that starts `wpa_cli` with a list of arguments.
- Check: in the client, `wpa_cli -i wlan0 list_networks` shows the flag `[TEMP-DISABLED]` with the fault, and no such flag after the lift.

## 2. The wait of `playFaults`

- `playFaults` first waits for the full time of each edge, also when a part of that time is over. Two edges with the times 5 s and 10 s thus start at 5 s and 15 s.
- The lab of netdiag calls `applyFault` and `liftFault` for each fault, so it does not need this function.
- Check: two edges with the times 5 s and 10 s start 5 s apart.

## 3. A loss on a weak radio

- Class: `wifi.weak`.
- `mac80211_hwsim` loses no frame at a weak signal. Thus the lab makes only the steady degree of the class. The degree with losses has cases only in the simulated world.
- Step: a loss on the radio medium that goes up when the signal goes down.
- Check: at the weak signal, `ping` to the gateway loses packets, and `iw` shows retries.
