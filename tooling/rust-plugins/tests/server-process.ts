import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FramedTransport } from "../../../apps/plugin-host/src/link/framed-transport.ts";
import { debugExecutable } from "../../rust/cargo.mjs";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
const EXECUTABLE = debugExecutable(REPOSITORY);
const running = new Map<ChildProcess, Promise<void>>();
const folders: string[] = [];

/** The core's executable in one of its other modes, and the link to it. */
export function startServerProcess(args: readonly string[]) {
  const child = spawn(EXECUTABLE, args, { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  const ended = new Promise<void>((resolve) => {
    child.once("close", () => resolve());
    child.once("error", (error) => {
      console.error(`${EXECUTABLE} does not start: ${error.message}`);
      resolve();
    });
  });
  running.set(child, ended);
  void ended.then(() => running.delete(child));
  const link = new FramedTransport(child.stdout, child.stdin, (problem) => {
    console.error(`the link of ${args[0]} broke: ${problem}`);
    child.kill("SIGKILL");
  });
  return { link, ended };
}

/** A new folder on a real disk, there until `endProcesses`. */
export function temporaryFolder(): string {
  const scratch = join(REPOSITORY, ".test-tmp");
  mkdirSync(scratch, { recursive: true });
  const folder = mkdtempSync(join(scratch, "compiled-plugin-"));
  folders.push(folder);
  return folder;
}

/** Ends every process started so far and removes their files. */
export async function endProcesses(): Promise<void> {
  for (const child of running.keys()) child.kill("SIGKILL");
  await Promise.all(running.values());
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
}
