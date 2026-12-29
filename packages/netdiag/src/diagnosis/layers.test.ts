import { STACK_SCHEMA, layerParts, type Stack } from "@mark1russell7/system-stack";
import { NETWORK_LAYERS, type NetworkLayer } from "@mark1russell7/system-stack/catalog";
import { describe, expect, it } from "vitest";
import { LAYERS } from "../layer.ts";
import { STANDARD_CATALOG, STANDARD_FAULTS, STANDARD_FEATURES } from "./catalog.ts";
import { diagnose, type Evidence } from "./model.ts";

// The layers of netdiag are the network layers of `@mark1russell7/system-stack`. Thus a diagnosed fault names the parts
// of a stack that it can be in. The package is a development dependency, so the entries of netdiag do not load it.

const IDS = NETWORK_LAYERS.map((layer) => layer.id);

/** A shop on one computer. Each part is an example. */
const SHOP: Stack = {
  schema: STACK_SCHEMA,
  parts: [
    { id: "router", kind: "network" },
    { id: "resolver", kind: "resolver", needs: ["router"] },
    { id: "zone", kind: "dns-zone" },
    { id: "issuer", kind: "ca" },
    { id: "api", kind: "endpoint", needs: ["zone", "issuer"] },
    { id: "spare-resolver", kind: "resolver" },
    { id: "shop", kind: "service", needs: ["resolver", "api"] },
  ],
};

/** The layer of the shared catalog for the most probable fault of some evidence. */
function layerOf(evidence: readonly Evidence[]): { readonly fault: string; readonly layer: NetworkLayer } {
  const cause = diagnose(STANDARD_CATALOG, evidence).causes[0];
  const fault = STANDARD_FAULTS.find((each) => each.id === cause?.id);
  const layer = NETWORK_LAYERS.find((each) => each.id === fault?.layer);
  if (fault === undefined || layer === undefined) throw new Error(`The cause "${String(cause?.id)}" has no layer in the catalog of the layers.`);
  return { fault: fault.id, layer };
}

describe("the layers of netdiag and the network layers of a system stack", () => {
  it("are the same list, in the same order", () => {
    expect(LAYERS).toEqual(IDS);
  });

  it("have the layer of each fault and of each feature of the standard catalog", () => {
    expect(STANDARD_FAULTS.length).toBeGreaterThan(0);
    expect(STANDARD_FAULTS.filter((fault) => !IDS.includes(fault.layer)).map((fault) => fault.id)).toEqual([]);
    expect(STANDARD_FEATURES.filter((feature) => !IDS.includes(feature.layer)).map((feature) => feature.id)).toEqual([]);
  });
});

describe("the parts of a stack for a diagnosed fault", () => {
  const parts = (evidence: readonly Evidence[]): { readonly fault: string; readonly parts: readonly string[] } => {
    const { fault, layer } = layerOf(evidence);
    return { fault, parts: layerParts(SHOP, "shop", layer).map((part) => part.id) };
  };

  it("are the resolver and the DNS zone that the shop needs, when the resolver does not answer", () => {
    // The part `spare-resolver` has the kind of the layer, but the shop does not need it.
    expect(
      parts([
        { feature: "gateway.reply", value: "reply", primary: true },
        { feature: "dns.answer", value: "timeout", primary: true },
      ]),
    ).toEqual({ fault: "resolver.down", parts: ["resolver", "zone"] });
  });

  it("are the network, the certificate authority and the endpoint, when the server refuses the TLS handshake", () => {
    expect(
      parts([
        { feature: "tcp.connect", value: "connected", primary: true },
        { feature: "tls.handshake", value: "alert", primary: true },
      ]),
    ).toEqual({ fault: "tls.mismatch", parts: ["router", "issuer", "api"] });
  });
});
