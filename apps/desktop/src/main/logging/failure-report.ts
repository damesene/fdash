/**
 * A process exit code as text: on Windows a crash exits with an NTSTATUS code (3221225477 is
 * 0xC0000005, an access violation), which is only recognisable in hexadecimal.
 */
export function exitCodeText(code: number): string {
  if (code > 0xffff) return `${code} (0x${code.toString(16).toUpperCase().padStart(8, "0")})`;
  if (code < 0) return `${code} (0x${(code >>> 0).toString(16).toUpperCase().padStart(8, "0")})`;
  return String(code);
}

export interface FailureReport {
  /** What went wrong, for the user. */
  readonly message: string;
  /** The log file holding the details. */
  readonly logFile: string;
  /** The core's latest error lines, oldest first. */
  readonly errorLines: readonly string[];
}

/** The failure dialog's details: the latest error lines and where the full log is. */
export function failureDetail(report: FailureReport): string {
  const lines = report.errorLines.length === 0 ? [] : ["Last errors:", ...report.errorLines, ""];
  return [...lines, `The full log is in ${report.logFile}`].join("\n");
}
