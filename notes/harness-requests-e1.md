# Requests to the harness for the layer E1

These faults have no bar on the layer E1, because the Docker lab of `@mark1russell7/harness` (0.16.46) cannot make them. Each request gives the fault, the step that the lab needs, and the check of the step. The order is the order of the roadmap: the part "The order of the classes on E1" of `docs/ROADMAP.md`.

## 1. A radio

- Classes: `wifi.weak`, `wifi.busy`, `wifi.refused`.
- Question first: does a hosted runner of GitHub load the kernel module `mac80211_hwsim`? Nobody verified it. One small job answers it.
- Step, if the answer is yes: a client and an access point on two virtual radios, with the signal and the passphrase as parameters.
- If the answer is no, the limit of E1 in S7 needs a line for Wi-Fi. The ladder then shows these cells as impossible, with that source.

## 2. The link of the client down and up

- Class: `interface.down`.
- Step: `linkDown({ at: "client" })`, and its lift. The step sets the interface of the client down in its network namespace. The fabric of the layer E3 has the fault `link-down` already.
- Check: `ip -j link` in the client shows the state `DOWN`, and shows `UP` after the lift. The default route comes back too, because the kernel deletes the routes of an interface that goes down.

## 3. A DHCP server

- Class: `dhcp.none`.
- Step: a network where the client gets its address from a DHCP server in a container, and a fault that stops the server.
- Check: the client has an address before the fault. After a new start of its interface with the fault, it has none.

## 4. Networks with IPv6

- Class: `ipv6.broken`.
- Step: an option of the lab that gives each network an IPv6 prefix, and each container an address of the two families. The faults of layer 3 need a form for `ip6tables`.
- Check: the client connects to the target with IPv6. With the fault it connects with IPv4 only.

## 5. A clock for one process

- Class: `clock.wrong`.
- Step: an option that starts the client with a different time, for example with `libfaketime`.
- Check: the TLS check of Node.js in the client refuses a valid certificate with `CERT_NOT_YET_VALID` or `CERT_HAS_EXPIRED`.

## 6. One address on two containers

- Class: `address.conflict`.
- Step: a fault that adds the address of the client to a second container of the same network, and its lift.
- Check: `ip -j neigh` of the router shows the two MAC addresses for the address, one after the other.

## 7. A fault at a sibling host

- Classes: `resolver.slow`, and the silent form of `resolver.down`.
- The resolver of the kernel lab is a sibling host. The steps `netem` and `fault` act on the client, the target, the hops and the replicated groups, and not on a sibling.
- Step: a place for a sibling in `netem` and `fault`, for example `{ at: resolver }`.
- Check: with a delay of 500 ms at the resolver, a DNS answer takes 500 ms or more, and a connect to the target keeps its time.
- The silent form shows if netdiag tells a silent resolver from a silent gateway when the gateway answers. The loopback lab has no gateway, so the two causes have the same facts there.
- `resolver.slow` also needs a feature of the catalog for the time of a DNS answer.
