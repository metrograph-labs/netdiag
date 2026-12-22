import type { HostGrant } from "../scope.ts";
import { CYMRU_ZONES } from "./cymru.ts";
import { RDAP_BOOTSTRAP, RDAP_DNS_BOOTSTRAP, RDAP_DOMAIN_REGISTRIES, RDAP_REGISTRIES } from "./rdap.ts";
import { TRANSPARENCY_HOST } from "./transparency.ts";
import { WHOIS_IANA, WHOIS_SERVERS } from "./whois.ts";

// The grants of the lookups. The probes of the owners and of the origins send the addresses of a path to hosts that
// the user does not name as a target. Thus a check grants these hosts by name only when the user turns the lookups on.

/**
 * This function gives the grants by name of each host that the lookups reach. The hosts are the bootstrap host of IANA,
 * each registry of `RDAP_REGISTRIES` and each zone of `CYMRU_ZONES`. The text `reason` ends the note of each grant.
 */
export function lookupGrants(reason: string): HostGrant[] {
  const registries = [...new Set(Object.values(RDAP_BOOTSTRAP).map((url) => new URL(url).hostname)), ...RDAP_REGISTRIES];
  return [
    ...registries.map((host): HostGrant => ({ kind: "host", host, basis: "named", note: `a registry of RDAP for ${reason}` })),
    ...Object.values(CYMRU_ZONES).map((host): HostGrant => ({ kind: "host", host, basis: "named", note: `a DNS zone of Team Cymru for ${reason}` })),
  ];
}

/**
 * This function gives the grants by name of each host that the probe of the registrations reaches. The hosts are the
 * bootstrap host of IANA and each registry of `registries`. The probe sends names to these hosts, so a check grants them only on request.
 */
export function registrationGrants(reason: string, registries: readonly string[] = RDAP_DOMAIN_REGISTRIES): HostGrant[] {
  const hosts = [...new Set([new URL(RDAP_DNS_BOOTSTRAP).hostname, ...registries])];
  return hosts.map((host): HostGrant => ({ kind: "host", host, basis: "named", note: `a registry of RDAP for ${reason}` }));
}

/**
 * This function gives the grant by name of the search service of the logs of Certificate Transparency. The probe sends
 * the name of a target to this host, so a check grants it only on request.
 */
export function transparencyGrants(reason: string): HostGrant[] {
  return [{ kind: "host", host: TRANSPARENCY_HOST, basis: "named", note: `a search service of the certificate logs for ${reason}` }];
}

/**
 * This function gives the grants by name of each host that the WHOIS probe reaches. The hosts are the WHOIS server of
 * IANA and each server of `servers`. The probe sends names to these hosts, so a check grants them only on request.
 */
export function whoisGrants(reason: string, servers: readonly string[] = WHOIS_SERVERS): HostGrant[] {
  const hosts = [...new Set([WHOIS_IANA, ...servers])];
  return hosts.map((host): HostGrant => ({ kind: "host", host, basis: "named", note: `a WHOIS server for ${reason}` }));
}
