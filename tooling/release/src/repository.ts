import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Commit } from "./release-notes.ts";

/** The repository root, from this file's location (`tooling/release/src`). */
export const REPOSITORY_ROOT = join(import.meta.dirname, "..", "..", "..");

/** Where the API version is declared (ADR-0015); read as text so this tool needs no install. */
export const API_VERSION_FILE = "packages/contracts/src/versioning.ts";

const run = promisify(execFile);

/** The release version of the server line: `version` in the root `package.json`. */
export async function readPackageVersion(root = REPOSITORY_ROOT): Promise<string> {
  const text = await readFile(join(root, "package.json"), "utf8");
  const parsed: unknown = JSON.parse(text);
  const version = typeof parsed === "object" && parsed !== null ? Reflect.get(parsed, "version") : undefined;
  if (typeof version !== "string") throw new Error("package.json has no version");
  return version;
}

export function apiVersionIn(source: string): string | undefined {
  return /^export const API_VERSION = "([^"]+)";$/m.exec(source)?.[1];
}

export async function readApiVersion(root = REPOSITORY_ROOT): Promise<string> {
  const version = apiVersionIn(await readFile(join(root, API_VERSION_FILE), "utf8"));
  if (version === undefined) throw new Error(`No API_VERSION in ${API_VERSION_FILE}`);
  return version;
}

async function git(args: readonly string[], root: string): Promise<string> {
  const { stdout } = await run("git", [...args], { cwd: root, maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

export async function listTags(root = REPOSITORY_ROOT): Promise<string[]> {
  return (await git(["tag", "--list"], root)).split("\n").filter((tag) => tag !== "");
}

const FIELD = "\u001f";
const RECORD = "\u001e";

/** Commits reachable from `to` and not from `from`, newest first, without merge commits. */
export async function listCommits(
  from: string | undefined,
  to: string,
  root = REPOSITORY_ROOT,
): Promise<Commit[]> {
  const range = from === undefined ? to : `${from}..${to}`;
  const out = await git(["log", "--no-merges", `--format=%H${FIELD}%s${FIELD}%b${RECORD}`, range], root);
  return out
    .split(RECORD)
    .map((record) => record.replace(/^\n/, ""))
    .filter((record) => record !== "")
    .map((record) => {
      const [hash = "", subject = "", body = ""] = record.split(FIELD);
      return { hash, subject, body };
    });
}
