import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { FingerprintMarks, KeptComponents } from "./lost-fingerprints.ts";

/** The repository root, from this file's location (`tooling/release/src`). */
const REPOSITORY_ROOT = join(import.meta.dirname, "..", "..", "..");

/** Where the API version is declared (ADR-0015); read as text so this tool needs no install. */
const API_VERSION_FILE = "packages/contracts/src/versioning.ts";

const run = promisify(execFile);

/** The release version of the server line: `version` in the root `package.json`. */
export async function readPackageVersion(file = "package.json", root = REPOSITORY_ROOT): Promise<string> {
  const text = await readFile(join(root, file), "utf8");
  const parsed: unknown = JSON.parse(text);
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("version" in parsed) ||
    typeof parsed.version !== "string"
  )
    throw new Error(`${file} has no version`);
  return parsed.version;
}

/** Sets `version` in a `package.json` and leaves the rest of its text as it is. */
export async function writePackageVersion(
  version: string,
  file: string,
  root = REPOSITORY_ROOT,
): Promise<void> {
  const current = await readPackageVersion(file, root);
  const text = await readFile(join(root, file), "utf8");
  await writeFile(join(root, file), text.replace(`"version": "${current}"`, `"version": "${version}"`));
}

export const readRepositoryFile = (file: string, root = REPOSITORY_ROOT): Promise<string> =>
  readFile(join(root, file), "utf8");

export const writeRepositoryFile = (file: string, text: string, root = REPOSITORY_ROOT): Promise<void> =>
  writeFile(join(root, file), text);

export function apiVersionIn(source: string): string | undefined {
  return /^export const API_VERSION = "([^"]+)";$/m.exec(source)?.[1];
}

export async function readApiVersion(root = REPOSITORY_ROOT): Promise<string> {
  const version = apiVersionIn(await readFile(join(root, API_VERSION_FILE), "utf8"));
  if (version === undefined) throw new Error(`No API_VERSION in ${API_VERSION_FILE}`);
  return version;
}

/** Where the version of the plugin API is declared (ADR-0020). */
const PLUGIN_API_VERSION_FILE = "packages/contracts/src/generated/plugin-runtime-methods.ts";

export async function readPluginApiVersion(root = REPOSITORY_ROOT): Promise<string> {
  const source = await readFile(join(root, PLUGIN_API_VERSION_FILE), "utf8");
  const version = /^export const PLUGIN_API_VERSION = "([^"]+)";$/m.exec(source)?.[1];
  if (version === undefined) throw new Error(`No PLUGIN_API_VERSION in ${PLUGIN_API_VERSION_FILE}`);
  return version;
}

/** Holds the fingerprints of the APIs (ADR-0048): `<api>/<line>/<version>.json`. */
const FINGERPRINTS = "packages/contracts/api";

function releasedIn(file: string, text: string): string | null {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null || !("released" in parsed))
    throw new Error(`${file} does not say whether it is released`);
  return typeof parsed.released === "string" ? parsed.released : null;
}

/** The fingerprints as they are at a tag or commit; none at one from before them. */
export async function readFingerprintMarks(at: string, root = REPOSITORY_ROOT): Promise<FingerprintMarks> {
  const listed = await git(["ls-tree", "-r", "--name-only", at, "--", FINGERPRINTS], root);
  const files = listed.split("\n").filter((file) => /\/\d+\.\d+\.\d+\.json$/.test(file));
  const marks = files.map(async (file) => [
    file,
    releasedIn(file, await git(["show", `${at}:${file}`], root)),
  ]);
  return Object.fromEntries(await Promise.all(marks)) as FingerprintMarks;
}

/** The components kept beside the fingerprints as they are at a tag or commit. */
export async function readKeptComponents(at: string, root = REPOSITORY_ROOT): Promise<KeptComponents> {
  const listed = await git(["ls-tree", "-r", at, "--", FINGERPRINTS], root);
  // `100644 blob <hash><tab><path>`
  const files = listed.matchAll(/^\d+ blob ([0-9a-f]+)\t(.+\.wasm)$/gm);
  return Object.fromEntries([...files].map(([, hash = "", path = ""]) => [path, hash]));
}

/** The release that the committed fingerprint of an API's version names (ADR-0048); `null` while none has it. */
export async function readFingerprintRelease(
  api: "plugin" | "http",
  version: string,
  root = REPOSITORY_ROOT,
): Promise<string | null> {
  const [major, minor] = version.split(".");
  const line = major === "0" ? `0.${minor ?? ""}` : (major ?? "");
  const file = `${FINGERPRINTS}/${api}/${line}/${version}.json`;
  return releasedIn(file, await readFile(join(root, file), "utf8"));
}

async function git(args: readonly string[], root: string): Promise<string> {
  const { stdout } = await run("git", [...args], { cwd: root, maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

/** The tags of the commits that the current one is made on, its own among them. */
export async function listEarlierTags(root = REPOSITORY_ROOT): Promise<string[]> {
  return (await git(["tag", "--merged", "HEAD"], root)).split("\n").filter((tag) => tag !== "");
}

export async function listTags(root = REPOSITORY_ROOT): Promise<string[]> {
  return (await git(["tag", "--list"], root)).split("\n").filter((tag) => tag !== "");
}
