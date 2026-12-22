import { randomBytes } from "node:crypto";
import { link, mkdir, open, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";

// Files that only the user of the program can read. This module knows nothing of netdiag.
//
// - On POSIX, the file has the mode 0600 from its first byte, and a new folder has the mode 0700.
// - On Windows, these modes have no effect. Thus the module sets the access list of the file with `icacls`: it removes
//   the inherited entries and gives access to the security id of the user only. It writes the bytes after that.
// - The bytes go to a temporary file in the same folder first. Thus no reader sees a file with a part of the bytes.

/** This function starts a program with an argument list and no shell. It is the function `runCommand` of `@procedures/shell`. */
export type RunProgram = (command: string, options: { readonly args: string[] }) => Promise<{ readonly success: boolean; readonly stdout: string }>;

/** The parts of the computer that a private file uses. */
export interface PrivateFileSystem {
  readonly platform: NodeJS.Platform;
  readonly run: RunProgram;
  /** The folder of Windows, for the paths of `whoami.exe` and `icacls.exe`. The default is `C:\Windows`. */
  readonly systemRoot?: string | undefined;
}

/** The form of a security id of Windows, for example `S-1-5-21-1-2-3-1001`. */
const SECURITY_ID = /\bS-1-\d+(?:-\d+)+\b/;

/** This function makes the access list of a file on Windows: full access for the user of the program, and no other entry. */
async function restrictOnWindows(path: string, system: PrivateFileSystem): Promise<void> {
  const tool = (name: string): string => `${system.systemRoot ?? "C:\\Windows"}\\System32\\${name}`;
  const who = await system.run(tool("whoami.exe"), { args: ["/user", "/fo", "csv", "/nh"] });
  const id = who.success ? SECURITY_ID.exec(who.stdout)?.[0] : undefined;
  if (id === undefined) throw new Error("The program cannot read the security id of the user, thus it cannot make a private file.");
  const list = await system.run(tool("icacls.exe"), { args: [path, "/inheritance:r", "/grant:r", `*${id}:F`] });
  if (!list.success) throw new Error("The program cannot set the access list of a private file.");
}

/** This function writes the bytes to a new temporary file that only the user can read, and gives its path. */
async function writeTemporary(path: string, bytes: Uint8Array, system: PrivateFileSystem): Promise<string> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = join(dirname(path), `.${randomBytes(8).toString("hex")}.tmp`);
  // The flag wx makes the file only when no file or link has its path.
  const file = await open(temporary, "wx", 0o600);
  try {
    if (system.platform === "win32") await restrictOnWindows(temporary, system);
    await file.writeFile(bytes);
  } catch (error) {
    await file.close();
    await rm(temporary, { force: true });
    throw error;
  }
  await file.close();
  return temporary;
}

/**
 * This function makes a private file with the bytes, and gives `true`. When the path has a file, the function changes
 * nothing and gives `false`. Two programs can use it at the same time: one of them makes the file.
 */
export async function createPrivateFile(path: string, bytes: Uint8Array, system: PrivateFileSystem): Promise<boolean> {
  const temporary = await writeTemporary(path, bytes, system);
  try {
    await link(temporary, path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  } finally {
    await rm(temporary, { force: true });
  }
}

/** This function writes the bytes to a private file. It replaces the file at the path in one step. */
export async function replacePrivateFile(path: string, bytes: Uint8Array, system: PrivateFileSystem): Promise<void> {
  const temporary = await writeTemporary(path, bytes, system);
  try {
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}
