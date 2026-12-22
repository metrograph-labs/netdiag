import type { FakeClock } from "@mark1russell7/algebra/clock";
import { TRANSPARENCY_HOST, transparencyGrants, type Grant, type RdapGet } from "@mark1russell7/netdiag";
import { REFERENCE_NAME, TARGET_NAME } from "../cases.ts";
import type { SimNetwork } from "./network.ts";

// The search service of the certificate logs in the simulated world. The real probe of netdiag sends its requests to
// this model through its port. An authority that browsers trust puts each certificate in the logs. Thus a server with a
// public root is in the logs, and a server with a private root by design is not. An inspection device changes the
// certificate that the client gets, and it changes nothing in the logs.

/** The time of one answer of the search service, in ms. The real service is slow, and its time gives no fact of the path. */
const SEARCH_MS = 900;

/** The grant of the search service in a visit of a user that permits the lookup. */
export const SIM_LOG_GRANTS: readonly Grant[] = transparencyGrants("a check of the simulated world");

/** This function gives the names of the simulated world that have a certificate in the logs. */
export function loggedNames(net: Pick<SimNetwork, "privateRoot">): readonly string[] {
  return [...(net.privateRoot("target") ? [] : [TARGET_NAME]), ...(net.privateRoot("reference") ? [] : [REFERENCE_NAME])];
}

/** This function gives the port of the search service. It answers in the JSON form of the service: a list of certificates. */
export function simLogs(net: Pick<SimNetwork, "privateRoot">, clock: Pick<FakeClock, "block">): RdapGet {
  const names = loggedNames(net);
  return (request) => {
    const url = new URL(request.url);
    if (url.hostname !== TRANSPARENCY_HOST) return Promise.reject(new Error(`The simulated world has no service at ${url.hostname}.`));
    clock.block(SEARCH_MS);
    const identity = url.searchParams.get("q");
    const rows = names
      .filter((name) => name === identity)
      .map((name) => ({ issuer_name: "C=US, O=Simulated Public Authority, CN=S1", common_name: name, name_value: name, not_before: "2026-10-01T00:00:00", not_after: "2026-12-30T00:00:00" }));
    return Promise.resolve({ status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify(rows) });
  };
}
