/**
 * Release lines and their tags (owner decision 2026-12-21, docs/releasing.md): the server line
 * (the core with the web UI, one Docker image) is tagged `v<version>`, the desktop app
 * `desktop-v<version>`. Each line has its own version.
 */
export type ReleaseLine = "server" | "desktop";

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

export function isPrerelease(version: Version): boolean {
  return version.prerelease.length > 0;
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
 * The tag the release notes start from: the highest earlier tag of the same line. A final release
 * skips pre-releases, so `v0.9.0` lists everything since `v0.8.0`, not since `v0.9.0-rc.2`.
 */
export function previousTag(current: ReleaseTag, tags: readonly string[]): ReleaseTag | undefined {
  const final = !isPrerelease(current.version);
  let best: ReleaseTag | undefined;
  for (const tag of tags) {
    const candidate = parseReleaseTag(tag);
    if (candidate === undefined || candidate.line !== current.line) continue;
    if (compareVersions(candidate.version, current.version) >= 0) continue;
    if (final && isPrerelease(candidate.version)) continue;
    if (best === undefined || compareVersions(candidate.version, best.version) > 0) best = candidate;
  }
  return best;
}

/**
 * Checks that a server release tag names the version in the root `package.json`, the one place the
 * release version is set (docs/releasing.md). Returns the problem, or undefined when they match.
 */
export function serverTagProblem(tag: string, packageVersion: string): string | undefined {
  const parsed = parseReleaseTag(tag);
  if (parsed === undefined) return `${tag} is not a release tag (v<semver> or desktop-v<semver>)`;
  if (parsed.line !== "server") return `${tag} is a ${parsed.line} tag, not a server tag (v<semver>)`;
  if (parsed.version.text !== packageVersion)
    return `${tag} does not match the version ${packageVersion} in package.json: set "version" to ${parsed.version.text} first`;
  return undefined;
}
