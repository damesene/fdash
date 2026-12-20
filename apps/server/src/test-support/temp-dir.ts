import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Temporary directories for the server's tests, as in `adapters-node` (whose test support is not
 * part of its public API). They live on disk under `<repo>/.test-tmp` (or `FDASH_TEST_TMPDIR`)
 * instead of the OS temp dir, because `/tmp` may be memory-backed and some tests create many or
 * large files.
 */
const DEFAULT_BASE = fileURLToPath(new URL("../../../../.test-tmp/", import.meta.url));

export interface TempDir {
  readonly path: string;
  remove(): void;
}

/** The directory the temporary directories are made in (also for logs a test leaves behind). */
export function testTmpBase(): string {
  // biome-ignore lint/style/noProcessEnv: test-only override of the scratch location.
  const base = process.env.FDASH_TEST_TMPDIR ?? DEFAULT_BASE;
  mkdirSync(base, { recursive: true });
  return base;
}

export function createTempDir(prefix: string): TempDir {
  const path = mkdtempSync(join(testTmpBase(), `${prefix}-`));
  return {
    path,
    remove: () => rmSync(path, { recursive: true, force: true }),
  };
}
