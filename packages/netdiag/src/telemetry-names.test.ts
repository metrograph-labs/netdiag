import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { build } from "tsdown";
import { describe, expect, it } from "vitest";
import * as core from "./core.ts";
import { LAYERS } from "./layer.ts";
import * as names from "./telemetry-names.ts";

const SOURCE = import.meta.dirname;
const manifest = JSON.parse(readFileSync(join(SOURCE, "../package.json"), "utf8")) as { readonly exports: Readonly<Record<string, string>> };

/** The source file of an entry of the package, from the field `exports`. */
function entryFile(entry: string): string {
  const file = manifest.exports[entry];
  if (file === undefined) throw new Error(`The package has no entry "${entry}".`);
  return join(SOURCE, "..", file);
}

/** The modules out of the package that a file imports, also through each file of the package. A type import counts too. */
function outsideImports(file: string, seen = new Set<string>()): Set<string> {
  const outside = new Set<string>();
  if (seen.has(file)) return outside;
  seen.add(file);
  for (const [, specifier = ""] of readFileSync(file, "utf8").matchAll(/(?:\bfrom\s+|^\s*import\s+|\bimport\()"([^"]+)"/gmu)) {
    if (!specifier.startsWith(".")) outside.add(specifier);
    else for (const each of outsideImports(join(dirname(file), specifier), seen)) outside.add(each);
  }
  return outside;
}

/** The code that a page loads for an entry: one minified module, with each package that the entry imports. */
interface PageCode {
  readonly code: string;
  /** The modules that the code still imports. A browser has none of the `node:` modules. */
  readonly imports: readonly string[];
}

async function pageCode(entry: string): Promise<PageCode> {
  const { bundles } = await build({
    config: false,
    entry: { page: entryFile(entry) },
    format: "esm",
    platform: "browser",
    write: false,
    minify: true,
    dts: false,
    sourcemap: false,
    logLevel: "error",
    deps: { alwaysBundle: [/^[^.]/u] },
  });
  const chunks = bundles.flatMap((bundle) => bundle.chunks).filter((chunk) => chunk.type === "chunk");
  return { code: chunks.map((chunk) => chunk.code).join("\n"), imports: chunks.flatMap((chunk) => chunk.imports) };
}

/** The limit of the size of the entry `./names` in a page, in bytes of minified code. The entry had 852 bytes on 2026-12-29. */
const NAMES_LIMIT_BYTES = 1024;

/** The guard against a build that never ends, in milliseconds. It is not a limit of the speed. */
const BUILD_GUARD_MS = 60_000;

describe("the code that a page loads", { timeout: BUILD_GUARD_MS }, () => {
  it.each(["./names", "./core"])("has no import for the entry %s, so a browser can load it", async (entry) => {
    expect((await pageCode(entry)).imports).toEqual([]);
  });

  it("has the imports of the node: modules for the root entry, which shows that the check sees them", async () => {
    expect((await pageCode(".")).imports).toContain("node:net");
  });

  it("loads the entry ./names from its text alone, in the limit of its size", async () => {
    const { code } = await pageCode("./names");
    // A module of a data: address has no folder and no package. Thus the names come only from this text.
    const loaded = (await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(code)}`)) as typeof names;
    expect(loaded.LAYERS).toEqual(LAYERS);
    expect(loaded.PROBE_ATTRIBUTES).toEqual(names.PROBE_ATTRIBUTES);
    expect(loaded.DIAGNOSIS_ATTRIBUTES).toEqual(names.DIAGNOSIS_ATTRIBUTES);
    expect([loaded.PROBE_SPAN, loaded.DIAGNOSIS_EVENT]).toEqual([names.PROBE_SPAN, names.DIAGNOSIS_EVENT]);
    expect(Buffer.byteLength(code)).toBeLessThanOrEqual(NAMES_LIMIT_BYTES);
  });
});

describe("the entry ./names", () => {
  it("imports no node: module and no other package, so a browser can load it", () => {
    expect([...outsideImports(entryFile("./names"))]).toEqual([]);
    // The control: the same walk finds the node: modules and the packages of the root entry.
    const root = [...outsideImports(entryFile("."))];
    expect(root.some((specifier) => specifier.startsWith("node:"))).toBe(true);
    expect(root).toContain("@opentelemetry/api");
  });

  it("gives the layers in their order, and the same names as the core", () => {
    expect(names.LAYERS).toBe(LAYERS);
    expect(names.LAYERS.map(names.layerRank)).toEqual(LAYERS.map((_, rank) => rank));
    expect([core.PROBE_SPAN, core.PROBE_ATTRIBUTES, core.DIAGNOSIS_EVENT, core.DIAGNOSIS_ATTRIBUTES]).toEqual([
      names.PROBE_SPAN,
      names.PROBE_ATTRIBUTES,
      names.DIAGNOSIS_EVENT,
      names.DIAGNOSIS_ATTRIBUTES,
    ]);
  });

  it("keeps each name that a stored span or event has", () => {
    // A store keeps the old names. Thus a changed name breaks each query of the old records.
    expect(Object.values(names.PROBE_ATTRIBUTES)).toEqual([
      "netdiag.probe.id",
      "netdiag.probe.version",
      "netdiag.probe.layer",
      "netdiag.probe.mode",
      "netdiag.probe.tool",
      "netdiag.probe.status",
      "netdiag.probe.stage",
      "netdiag.fact.count",
      "netdiag.fact.kinds",
    ]);
    expect([names.PROBE_SPAN, names.DIAGNOSIS_EVENT, ...Object.values(names.DIAGNOSIS_ATTRIBUTES)]).toEqual([
      "probe",
      "netdiag.diagnosis",
      "netdiag.cause.id",
      "netdiag.cause.kind",
      "netdiag.cause.layer",
      "netdiag.cause.probability",
      "netdiag.next.id",
      "netdiag.next.gain",
    ]);
  });
});
