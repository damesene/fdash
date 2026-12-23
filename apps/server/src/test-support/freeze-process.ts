import { execFileSync } from "node:child_process";

/** Suspends every thread of a process; 0x0800 is PROCESS_SUSPEND_RESUME. A failure is an exit code. */
const WINDOWS_SUSPEND = `
$ErrorActionPreference = 'Stop'
$api = Add-Type -PassThru -Namespace Fdash -Name Freeze -MemberDefinition '
[DllImport("kernel32.dll")] public static extern System.IntPtr OpenProcess(int access, bool inherit, int pid);
[DllImport("ntdll.dll")] public static extern int NtSuspendProcess(System.IntPtr process);'
exit $api::NtSuspendProcess($api::OpenProcess(0x0800, $false, PID))`;

/** Makes a process hang without ending it, as a worker stuck in a call does (Windows has no SIGSTOP). */
export function freezeProcess(pid: number): void {
  if (process.platform !== "win32") {
    process.kill(pid, "SIGSTOP");
    return;
  }
  // Encoded, so the quotes of the script survive the command line.
  const script = Buffer.from(WINDOWS_SUSPEND.replace("PID", String(pid)), "utf16le").toString("base64");
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", script]);
}
