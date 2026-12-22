import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { createPrivateFile, replacePrivateFile, type PrivateFileSystem, type RunProgram } from "./private-file.ts";

const POSIX: PrivateFileSystem = { platform: "linux", run: () => Promise.reject(new Error("POSIX starts no program.")) };
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const modeOf = (path: string): string => (statSync(path).mode & 0o777).toString(8);
/** Windows has no modes, thus these tests examine the modes on the other systems only. */
const posixIt = process.platform === "win32" ? it.skip : it;

function folder(): string {
  const path = mkdtempSync(join(tmpdir(), "netdiag-private-"));
  onTestFinished(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

describe("a private file", () => {
  posixIt("has the mode 0600 in a new folder with the mode 0700", async () => {
    const path = join(folder(), "data", "key");
    expect(await createPrivateFile(path, bytes("one"), POSIX)).toBe(true);
    expect(modeOf(path)).toBe("600");
    expect(modeOf(join(path, ".."))).toBe("700");
    // A replace gives the mode 0600 also when the old file had a wider mode.
    chmodSync(path, 0o644);
    await replacePrivateFile(path, bytes("two"), POSIX);
    expect(modeOf(path)).toBe("600");
    expect(readFileSync(path, "utf8")).toBe("two");
  });

  it("is made one time: of many programs at the same time, one makes the file", async () => {
    const root = folder();
    const path = join(root, "key");
    const made = await Promise.all(["a", "b", "c", "d", "e", "f"].map((text) => createPrivateFile(path, bytes(text.repeat(32)), POSIX)));
    expect(made.filter(Boolean)).toHaveLength(1);
    expect(readFileSync(path, "utf8")).toMatch(/^([a-f])\1{31}$/);
    // No temporary file stays.
    expect(readdirSync(root)).toEqual(["key"]);
  });

  it("gets its access list on Windows before its bytes, for the user only", async () => {
    const root = folder();
    const path = join(root, "key");
    const calls: string[][] = [];
    const run: RunProgram = (command, { args }) => {
      const file = args[0] ?? "";
      calls.push([command, ...(existsSync(file) ? [`${readFileSync(file).length} bytes`, ...args.slice(1)] : args)]);
      return Promise.resolve({ success: true, stdout: command.endsWith("whoami.exe") ? '"pc\\user","S-1-5-21-1-2-3-1001"\r\n' : "" });
    };
    expect(await createPrivateFile(path, bytes("one"), { platform: "win32", run, systemRoot: "D:\\Win" })).toBe(true);
    expect(calls).toEqual([
      ["D:\\Win\\System32\\whoami.exe", "/user", "/fo", "csv", "/nh"],
      ["D:\\Win\\System32\\icacls.exe", "0 bytes", "/inheritance:r", "/grant:r", "*S-1-5-21-1-2-3-1001:F"],
    ]);
  });

  it("is not made when Windows gives no user or refuses the access list", async () => {
    const root = folder();
    const path = join(root, "key");
    const noUser: RunProgram = () => Promise.resolve({ success: true, stdout: "user\n" });
    const noList: RunProgram = (command) => Promise.resolve(command.endsWith("whoami.exe") ? { success: true, stdout: '"user","S-1-5-21-7"' } : { success: false, stdout: "" });
    await expect(createPrivateFile(path, bytes("one"), { platform: "win32", run: noUser })).rejects.toThrow("security id");
    await expect(createPrivateFile(path, bytes("one"), { platform: "win32", run: noList })).rejects.toThrow("access list");
    expect(readdirSync(root)).toEqual([]);
  });
});
