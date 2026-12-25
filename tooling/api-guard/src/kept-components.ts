import { copyFile, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { REPOSITORY_ROOT } from "@fdash-app/wit-codegen";
import { CURRENT, currentSealProblem } from "./component-seal.ts";
import type { Fingerprint, StoredFingerprint } from "./judge.ts";
import { PLUGIN_VERSIONS, versionFile } from "./stored-fingerprints.ts";

/**
 * The WebAssembly test plugin as it was built for each released version of the plugin API, beside the fingerprint of
 * the version. `plugin-versions.conformance.ts` runs every one, which shows that what was built for a version still
 * works. A version without a release has none: its component is the current test plugin, so it is not committed twice.
 */
const keptFile = (version: string) => versionFile("plugin", version, "wasm");

const read = (file: string) => readFile(join(REPOSITORY_ROOT, file)).catch(() => undefined);

/** The versions of the plugin API that a component names in its imports and exports. */
export function versionsIn(component: Uint8Array): readonly string[] {
  const names = Buffer.from(component).toString("latin1");
  const versions = names.matchAll(/fdash:plugin\/[a-z-]+@(\d+\.\d+\.\d+)/g);
  return [...new Set([...versions].map(([, version]) => version ?? ""))];
}

/** Why `component` is not one that was built for the version. */
export function wrongBuild(version: string, component: Uint8Array | undefined): string | undefined {
  const built = component === undefined ? undefined : versionsIn(component);
  if (built?.length === 1 && built[0] === version) return undefined;
  if (built === undefined) return "is missing";
  return `is built for ${built.join(", ") || "no version of the plugin API"}`;
}

/** Fails unless the current test plugin is built for `version` from the sources as they are: it is about to be kept for good. */
export async function requireCurrentComponent(version: string): Promise<void> {
  const problem = wrongBuild(version, await read(CURRENT)) ?? (await currentSealProblem());
  if (problem !== undefined)
    throw new Error(
      `${CURRENT} ${problem}, and the plugin API ${version} would keep it: run tooling/wasm-test-plugin/build.sh first.`,
    );
}

/** Puts the test plugin beside the fingerprint of a released version, and takes it away when the mark is gone. */
export async function keepComponent({ version, released }: Fingerprint): Promise<void> {
  const kept = join(REPOSITORY_ROOT, keptFile(version));
  if (released === null) await rm(kept, { force: true });
  else await copyFile(join(REPOSITORY_ROOT, CURRENT), kept);
}

/** Every component beside the fingerprints of the plugin API, relative to the repository. */
export async function keptComponents(): Promise<readonly string[]> {
  const files = await readdir(join(REPOSITORY_ROOT, PLUGIN_VERSIONS), { recursive: true });
  return files
    .filter((file) => file.endsWith(".wasm"))
    .map((file) => `${PLUGIN_VERSIONS}/${file.replaceAll("\\", "/")}`);
}

/**
 * What is wrong with the component of each version. `kept`: every component that is there; `readComponent` answers
 * nothing for a file that is not.
 */
export async function componentProblems(
  stored: readonly StoredFingerprint[],
  kept: readonly string[],
  readComponent: (file: string) => Promise<Uint8Array | undefined> = read,
): Promise<readonly string[]> {
  const expected = stored.map(({ fingerprint }) => keptFile(fingerprint.version));
  const leftOver = kept
    .filter((file) => !expected.includes(file))
    .map((file) => `${file} belongs to no version that is supported: delete it.`);
  const problems = stored.map(async ({ fingerprint: { version, released } }) => {
    const own = await readComponent(keptFile(version));
    if (released === null && own !== undefined)
      return `${keptFile(version)} is there, but no release has ${version}: run pnpm api:update.`;
    const file = released === null ? CURRENT : keptFile(version);
    const problem = wrongBuild(version, released === null ? await readComponent(CURRENT) : own);
    return problem === undefined ? undefined : `${file} ${problem}; the plugin API ${version} needs it.`;
  });
  return [...leftOver, ...(await Promise.all(problems)).filter((problem) => problem !== undefined)];
}
