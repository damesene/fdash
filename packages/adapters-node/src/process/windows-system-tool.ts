import { join } from "node:path";

/**
 * The full path of a program in Windows' `System32`. Never a bare name: Windows looks for that in the
 * current directory first, so a planted file could run instead.
 */
export function windowsSystemTool(...names: readonly string[]): string {
  // biome-ignore lint/style/noProcessEnv: Windows tells its own folder only through the environment.
  return join(process.env.SystemRoot ?? "C:\\Windows", "System32", ...names);
}
