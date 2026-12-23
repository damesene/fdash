import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * A temporary folder for the desktop app's tests under `<repo>/.test-tmp` (or `FDASH_TEST_TMPDIR`),
 * as in the server's tests: the OS temp folder may be memory-backed.
 */
const DEFAULT_BASE = fileURLToPath(new URL("../../../../.test-tmp/", import.meta.url));

export function createTempDir(prefix: string): { readonly path: string; remove(): void } {
  // biome-ignore lint/style/noProcessEnv: test-only override of the scratch location.
  const base = process.env.FDASH_TEST_TMPDIR ?? DEFAULT_BASE;
  mkdirSync(base, { recursive: true });
  const path = mkdtempSync(join(base, `${prefix}-`));
  return { path, remove: () => rmSync(path, { recursive: true, force: true }) };
}
