/**
 * Release lines and their tags (owner decision 2026-12-21, docs/releasing.md): the server line
 * (the core with the web UI, one Docker image) is tagged `v<version>`, the desktop app
 * `desktop-v<version>`. Each line has its own version.
 */
export type ReleaseLine = "server" | "desktop";

/**
 * The highest major version a release of either line may have. Owner decision 2026-12-25: versions stay below 1.0
 * until the owner says that 1.0 comes, as it promises that stored data is migrated from then on. Raise it only for that
 * decision, with its line in docs/decisions-log.md.
 */
export const HIGHEST_MAJOR_VERSION: number = 0;

const TAG_PREFIX: Readonly<Record<ReleaseLine, string>> = { server: "v", desktop: "desktop-v" };

/** Semantic version without build metadata: `1.2.3` or `1.2.3-rc.1`. */
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

export interface Version {
  readonly text: string;
  readonly core: readonly [number, number, number];
  /** Pre-release identifiers (`rc.1` gives `["rc", "1"]`); empty for a final release. */
  readonly prerelease: readonly string[];
}

export interface ReleaseTag {
  readonly tag: string;
  readonly line: ReleaseLine;
  readonly version: Version;
}

export function parseVersion(text: string): Version | undefined {
  const match = SEMVER.exec(text);
  if (match === null) return undefined;
  const [, major, minor, patch, pre] = match;
  return {
    text,
    core: [Number(major), Number(minor), Number(patch)],
    prerelease: pre === undefined ? [] : pre.split("."),
  };
}

/** The line and version of a release tag; undefined for any other tag (`m5-done`, `v1`, ...). */
export function parseReleaseTag(tag: string): ReleaseTag | undefined {
  for (const line of ["desktop", "server"] as const) {
    const prefix = TAG_PREFIX[line];
    if (!tag.startsWith(prefix)) continue;
    const version = parseVersion(tag.slice(prefix.length));
    return version === undefined ? undefined : { tag, line, version };
  }
  return undefined;
}

function compareIdentifiers(a: string, b: string): number {
  const numeric = /^\d+$/;
  const aNumber = numeric.test(a);
  const bNumber = numeric.test(b);
  if (aNumber && bNumber) return Number(a) - Number(b);
  if (aNumber !== bNumber) return aNumber ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Semantic version precedence (semver.org item 11): negative when `a` comes first. */
export function compareVersions(a: Version, b: Version): number {
  for (let index = 0; index < 3; index += 1) {
    const difference = (a.core[index] ?? 0) - (b.core[index] ?? 0);
    if (difference !== 0) return difference;
  }
  if (a.prerelease.length === 0 || b.prerelease.length === 0)
    return b.prerelease.length - a.prerelease.length;
  const length = Math.max(a.prerelease.length, b.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const left = a.prerelease[index];
    const right = b.prerelease[index];
    if (left === undefined) return -1;
    if (right === undefined) return 1;
    const difference = compareIdentifiers(left, right);
    if (difference !== 0) return difference;
  }
  return 0;
}

/**
 * Checks that the fingerprints of the APIs are marked as released before a tag makes them so (ADR-0048): from then on
 * they never change. `releases` has the mark of each API's current version.
 */
export function unmarkedApiProblem(
  tag: string,
  releases: Readonly<Record<string, string | null>>,
): string | undefined {
  const unmarked = Object.keys(releases).filter((name) => releases[name] === null);
  if (unmarked.length === 0) return undefined;
  return `${tag} would release versions that may still change (${unmarked.join(", ")}): run pnpm api:update --release ${tag} and commit first`;
}

/** Where each line's version is set, the one place per line (docs/releasing.md). */
export const VERSION_FILES: Readonly<Record<ReleaseLine, string>> = {
  server: "package.json",
  desktop: "apps/desktop/package.json",
};

/**
 * Checks that a release tag names the version of its line: the root `package.json` for `v*`, the
 * desktop app's `package.json` for `desktop-v*`, and that the owner allows its major version. Returns the problem, or undefined when they match.
 */
export function releaseTagProblem(
  tag: string,
  versions: Readonly<Record<ReleaseLine, string>>,
): string | undefined {
  const parsed = parseReleaseTag(tag);
  if (parsed === undefined) return `${tag} is not a release tag (v<semver> or desktop-v<semver>)`;
  const [major] = parsed.version.core;
  if (major > HIGHEST_MAJOR_VERSION)
    return `${tag} is above ${HIGHEST_MAJOR_VERSION}.x: 1.0 comes only when the owner decides it (HIGHEST_MAJOR_VERSION in tooling/release/src/release-tag.ts)`;
  const expected = versions[parsed.line];
  if (parsed.version.text !== expected)
    return `${tag} does not match the version ${expected} in ${VERSION_FILES[parsed.line]}: set "version" to ${parsed.version.text} first`;
  return undefined;
}
