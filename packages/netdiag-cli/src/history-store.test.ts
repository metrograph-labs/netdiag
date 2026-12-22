import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isFactOf, TLS_HANDSHAKE, type Fact, type VisitStep } from "@mark1russell7/netdiag";
import { describe, expect, it, onTestFinished } from "vitest";
import { dataFolder, HISTORY_KEY_FILE, openHistory, withHistory } from "./history-store.ts";
import type { PrivateFileSystem } from "./private-file.ts";

const SYSTEM: PrivateFileSystem = { platform: process.platform === "win32" ? "linux" : process.platform, run: () => Promise.reject(new Error("No program.")) };
const HOST = "www.shop.test";
const ADDRESS = "192.0.2.7";
const ROOT = "AB:CD:EF:01:23:45";
const NOW = "2026-01-02T03:04:05.000Z";
const posixIt = process.platform === "win32" ? it.skip : it;

function folder(): string {
  const path = mkdtempSync(join(tmpdir(), "netdiag-history-"));
  onTestFinished(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

const open = (path: string) => openHistory({ folder: path, system: SYSTEM, now: () => NOW });

/** The step of a TLS handshake with a root. */
function handshake(root: string): VisitStep {
  const certificate = { subject: HOST, issuer: "Test CA", names: [HOST], validFrom: NOW, validTo: NOW, fingerprint256: "00", selfSigned: false, chain: 2, trust: "private", root };
  const value = { address: ADDRESS, port: 443, servername: HOST, outcome: "ok", ms: 1, trusted: true, certificate };
  const fact = { id: "f1", kind: "tls.handshake", layer: "tls", subject: { host: ADDRESS, kind: "ipv4", port: 443 }, value };
  if (!isFactOf(TLS_HANDSHAKE, fact as unknown as Fact)) throw new Error("The fact of the test is not a TLS handshake.");
  return { kind: "fact", role: "target", host: HOST, fact } as unknown as VisitStep;
}

/** This function gives the names and the texts of all files under a folder. */
function filesOf(path: string): string {
  return readdirSync(path, { recursive: true, withFileTypes: true })
    .map((entry) => (entry.isFile() ? `${entry.name}\n${readFileSync(join(entry.parentPath, entry.name), "latin1")}` : entry.name))
    .join("\n");
}

describe("the history of the good checks", () => {
  it("gives the values of the last good check of a host and a port", async () => {
    const path = folder();
    const store = await open(path);
    expect(await store.read(HOST, 443)).toBeUndefined();
    expect(await store.keep(HOST, 443, [handshake(ROOT)])).toBe(true);
    // A new store reads the same key, thus the hashes compare.
    const again = await open(path);
    expect(again.hasher.id).toBe(store.hasher.id);
    expect(await again.read(HOST, 443)).toEqual({ checked: NOW, key: store.hasher.id, values: { "tls.root": [store.hasher.hash(ROOT)] } });
    expect(await again.read(HOST, 8443)).toBeUndefined();
    expect(await withHistory({ host: HOST }, 443, again)).toMatchObject({ host: HOST, history: { checked: NOW } });
    expect(await withHistory({ host: "other.test" }, 443, again)).toEqual({ host: "other.test" });
    // A check with no value keeps nothing.
    expect(await again.keep(HOST, 443, [])).toBe(false);
  });

  it("has no raw value in its files: no host, no address, no root and no key in a file of the history", async () => {
    const path = folder();
    const store = await open(path);
    await store.keep(HOST, 443, [handshake(ROOT)]);
    const files = filesOf(path);
    for (const raw of [HOST, "shop", ADDRESS, ROOT, ROOT.replaceAll(":", "")]) expect(files.toLowerCase()).not.toContain(raw.toLowerCase());
    const key = readFileSync(join(path, HISTORY_KEY_FILE));
    expect(key).toHaveLength(32);
    const history = filesOf(join(path, "history"));
    for (const form of ["hex", "base64", "base64url", "latin1"] as const) expect(history).not.toContain(key.toString(form));
    expect(history).toContain(store.hasher.id);
  });

  it("uses one key when many checks start at the same time", async () => {
    const path = folder();
    const stores = await Promise.all(Array.from({ length: 6 }, () => open(path)));
    expect(new Set(stores.map((store) => store.hasher.id)).size).toBe(1);
  });

  it("gives no history of a file that is not valid or of a different key", async () => {
    const path = folder();
    const store = await open(path);
    await store.keep(HOST, 443, [handshake(ROOT)]);
    const [name] = readdirSync(join(path, "history"));
    const file = join(path, "history", name ?? "");
    const good = readFileSync(file, "utf8");
    for (const bad of ["", "{", "null", "[]", good.replace("netdiag-history/1", "netdiag-history/9"), good.replace(store.hasher.id, "0".repeat(16)), good.replace(/\[[^\]]*\]/, "7")]) {
      writeFileSync(file, bad);
      expect(await store.read(HOST, 443), bad).toBeUndefined();
    }
  });

  posixIt("refuses a key that other users can read, and a key of a wrong length", async () => {
    const path = folder();
    await open(path);
    chmodSync(join(path, HISTORY_KEY_FILE), 0o644);
    await expect(open(path)).rejects.toThrow("Other users can read");
    const short = folder();
    mkdirSync(short, { recursive: true });
    writeFileSync(join(short, HISTORY_KEY_FILE), "short", { mode: 0o600 });
    await expect(open(short)).rejects.toThrow("has 5 bytes, not 32");
  });

  it("is in the data folder of the user", () => {
    expect(dataFolder("linux", {}, "/home/a")).toBe(join("/home/a", ".local", "share", "netdiag"));
    expect(dataFolder("linux", { XDG_DATA_HOME: "/data" }, "/home/a")).toBe(join("/data", "netdiag"));
    expect(dataFolder("linux", { XDG_DATA_HOME: "data" }, "/home/a")).toBe(join("/home/a", ".local", "share", "netdiag"));
    expect(dataFolder("darwin", {}, "/Users/a")).toBe(join("/Users/a", "Library", "Application Support", "netdiag"));
    expect(dataFolder("win32", { LOCALAPPDATA: "/local" }, "/a")).toBe(join("/local", "netdiag"));
  });
});
