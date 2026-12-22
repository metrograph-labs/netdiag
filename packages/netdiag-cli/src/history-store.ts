import { randomBytes } from "node:crypto";
import { open, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { HISTORY_KEY_BYTES, historyOf, machineHasher, type HistoryHasher, type HostHistory, type VisitHost, type VisitStep } from "@mark1russell7/netdiag";
import { createPrivateFile, replacePrivateFile, type PrivateFileSystem } from "./private-file.ts";

// The history of the good checks of this computer. The store has one key and one file for each host and port.
//
// - The key has 32 random bytes. The store makes it at its first use. The key stays in its file: no record, no report and
//   no log has it. A record has only the id of the key.
// - A file of the history has only keyed hashes, and its name is a keyed hash of the host and the port. Thus a person with
//   the files and without the key learns no host and no root.
// - The store is outside each repository, in the data folder of the user.

/** The format of a file of the history. A change to the shape of the file changes the format. */
export const HISTORY_FORMAT = "netdiag-history/1";

/** The name of the file of the key in the folder of the store. */
export const HISTORY_KEY_FILE = "history.key";

/** The history of the good checks. A check reads it before the visit, and keeps the values of a good check after it. */
export interface HistoryStore {
  /** The keyed hash of the values. The reader of the evidence compares the facts with it. */
  readonly hasher: HistoryHasher;
  /** This function gives the history of a host and a port, or `undefined` with no history of the key of the store. */
  readonly read: (host: string, port: number) => Promise<HostHistory | undefined>;
  /** This function keeps the values of the steps of a good check for one host. It gives `false` when the steps have no value to keep. */
  readonly keep: (host: string, port: number, steps: readonly VisitStep[]) => Promise<boolean>;
}

/** The options of `openHistory`. */
export interface HistoryStoreOptions {
  /** The folder of the store. */
  readonly folder: string;
  readonly system: PrivateFileSystem;
  /** The time of a good check, as an ISO 8601 time. The default is the time of the computer. */
  readonly now?: (() => string) | undefined;
}

/**
 * This function gives the data folder of netdiag for a user.
 *
 * - On Windows, it is `netdiag` in `LOCALAPPDATA`.
 * - On macOS, it is `Library/Application Support/netdiag` in the home folder.
 * - On each other system, it is `netdiag` in `XDG_DATA_HOME`, or in `.local/share` of the home folder.
 */
export function dataFolder(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  if (platform === "win32") return join(env["LOCALAPPDATA"] ?? join(home, "AppData", "Local"), "netdiag");
  if (platform === "darwin") return join(home, "Library", "Application Support", "netdiag");
  const data = env["XDG_DATA_HOME"];
  // The specification of XDG tells a program to ignore a relative path.
  return join(data !== undefined && isAbsolute(data) ? data : join(home, ".local", "share"), "netdiag");
}

const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";

/** This function reads the key of the store. On POSIX, it refuses a key that a different user can read. */
async function readKey(path: string, platform: NodeJS.Platform): Promise<Uint8Array | undefined> {
  const file = await open(path, "r").catch((error: unknown) => {
    if (isMissing(error)) return undefined;
    throw error;
  });
  if (file === undefined) return undefined;
  try {
    if (platform !== "win32" && ((await file.stat()).mode & 0o077) !== 0) throw new Error(`Other users can read the file ${HISTORY_KEY_FILE}. Remove it, and the next check makes a new key.`);
    const key = await file.readFile();
    if (key.length !== HISTORY_KEY_BYTES) throw new Error(`The file ${HISTORY_KEY_FILE} has ${key.length} bytes, not ${HISTORY_KEY_BYTES}. Remove it, and the next check makes a new key.`);
    return key;
  } finally {
    await file.close();
  }
}

/** This function gives the key of the store. The first use makes it. */
async function machineKey(folder: string, system: PrivateFileSystem): Promise<Uint8Array> {
  const path = join(folder, HISTORY_KEY_FILE);
  const known = await readKey(path, system.platform);
  if (known !== undefined) return known;
  // A different check can make the key at the same time. Then the key of that check is the key of the two.
  await createPrivateFile(path, randomBytes(HISTORY_KEY_BYTES), system);
  const made = await readKey(path, system.platform);
  if (made === undefined) throw new Error(`The program cannot make the file ${HISTORY_KEY_FILE}.`);
  return made;
}

const isTexts = (value: unknown): value is readonly string[] => Array.isArray(value) && value.every((each) => typeof each === "string");

/** This function reads the text of a file of the history. A file that is not valid, or of a different key, gives no history. */
function parseHistory(text: string, key: string): HostHistory | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  const { format, checked, key: id, values } = value as Record<string, unknown>;
  if (format !== HISTORY_FORMAT || typeof checked !== "string" || id !== key || typeof values !== "object" || values === null) return undefined;
  return Object.values(values).every(isTexts) ? { checked, key, values: values as HostHistory["values"] } : undefined;
}

/** This function opens the history of the good checks in a folder. The first use makes the folder and the key. */
export async function openHistory(options: HistoryStoreOptions): Promise<HistoryStore> {
  const { folder, system } = options;
  const hasher = machineHasher(await machineKey(folder, system));
  const pathOf = (host: string, port: number): string => join(folder, "history", `${hasher.hash(`host ${host} port ${port}`)}.json`);
  return {
    hasher,
    read: async (host, port) => {
      const text = await readFile(pathOf(host, port), "utf8").catch((error: unknown) => {
        if (isMissing(error)) return undefined;
        throw error;
      });
      return text === undefined ? undefined : parseHistory(text, hasher.id);
    },
    keep: async (host, port, steps) => {
      const history = historyOf(steps, { checked: options.now?.() ?? new Date().toISOString(), hasher }).get(host);
      if (history === undefined) return false;
      await replacePrivateFile(pathOf(host, port), new TextEncoder().encode(`${JSON.stringify({ format: HISTORY_FORMAT, ...history }, null, 2)}\n`), system);
      return true;
    },
  };
}

/** This function gives the host of a visit with its history, when the store has one. */
export async function withHistory(host: VisitHost, port: number, store: HistoryStore): Promise<VisitHost> {
  const history = await store.read(host.host, port);
  return history === undefined ? host : { ...host, history };
}
