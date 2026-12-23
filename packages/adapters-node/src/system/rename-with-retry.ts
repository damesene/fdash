import { rename } from "node:fs/promises";

/** Codes with which Windows refuses a rename while another process has either file open. */
const WINDOWS_BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);
const ATTEMPTS = 8;
const FIRST_DELAY_MS = 20;

export interface RenameRetryOptions {
  readonly platform?: NodeJS.Platform;
  readonly rename?: (from: string, to: string) => Promise<void>;
  readonly sleep?: (ms: number) => Promise<void>;
}

/**
 * `rename` that replaces `to`. On Windows, a rename over a file another process holds open (a
 * reader of the old state file, an antivirus or indexer scanning the new one) fails for a moment
 * with EPERM, EACCES or EBUSY, where POSIX would simply replace it; this retries with a growing
 * delay (about 2.5 s in all) before giving up with the last error. Elsewhere it is one `rename`.
 */
export async function renameWithRetry(
  from: string,
  to: string,
  options: RenameRetryOptions = {},
): Promise<void> {
  const move = options.rename ?? rename;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const retries = (options.platform ?? process.platform) === "win32" ? ATTEMPTS - 1 : 0;
  for (let attempt = 0; ; attempt += 1) {
    try {
      await move(from, to);
      return;
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (attempt >= retries || typeof code !== "string" || !WINDOWS_BUSY.has(code)) throw error;
      await sleep(FIRST_DELAY_MS * 2 ** attempt);
    }
  }
}
