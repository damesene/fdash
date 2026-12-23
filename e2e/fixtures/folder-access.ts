import { execFileSync } from "node:child_process";
import { chmodSync } from "node:fs";
import { join } from "node:path";

/** Forbids creating anything in `folder`, or allows it again, so a job into it fails. */
export function setWritable(folder: string, writable: boolean): void {
  if (process.platform !== "win32") {
    chmodSync(folder, writable ? 0o755 : 0o555);
    return;
  }
  // Windows has no mode bits: "add file" and "add folder" are denied to Everyone (S-1-1-0, whose
  // name depends on the language of Windows).
  // biome-ignore lint/style/noProcessEnv: Windows says only there where its system tools are.
  const icacls = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "icacls.exe");
  execFileSync(icacls, [folder, ...(writable ? ["/remove:d", "*S-1-1-0"] : ["/deny", "*S-1-1-0:(WD,AD)"])]);
}
