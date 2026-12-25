import { compareVersions, parseReleaseTag, type ReleaseTag } from "./release-tag.ts";

/** The committed fingerprints of the APIs by their path, each with the release it names (ADR-0048). */
export type FingerprintMarks = Readonly<Record<string, string | null>>;

/**
 * The newest final release of each line among `tags`. A release candidate promises nothing, so its fingerprints may
 * still change.
 */
export function lastReleases(tags: readonly string[]): readonly string[] {
  const last = new Map<ReleaseTag["line"], ReleaseTag>();
  for (const tag of tags) {
    const release = parseReleaseTag(tag);
    if (release === undefined || release.version.prerelease.length > 0) continue;
    const known = last.get(release.line);
    if (known === undefined || compareVersions(release.version, known.version) > 0)
      last.set(release.line, release);
  }
  return [...last.values()].map(({ tag }) => tag);
}

/** The components kept beside the fingerprints of the plugin API by their path, each with the hash git has of it. */
export type KeptComponents = Readonly<Record<string, string>>;

const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/"));

/**
 * Fingerprints that `release` had as released and that are gone now or name another release: deleted and written
 * again, they no longer say what others built on. A whole folder may go, which drops the version line.
 */
export function lostFingerprintProblems(
  release: string,
  then: FingerprintMarks,
  now: FingerprintMarks,
): readonly string[] {
  const folders = new Set(Object.keys(now).map(folderOf));
  return Object.entries(then)
    .filter(([path, mark]) => mark !== null && folders.has(folderOf(path)) && now[path] !== mark)
    .map(([path, mark]) => {
      const is = now[path] === undefined ? "it is gone" : `it says ${now[path] ?? "that none has it"}`;
      return `${path} was released with ${mark ?? ""}, as ${release} has it, and now ${is}: take the file of ${release} back (git checkout ${release} -- ${path})`;
    });
}

/** Components that `release` had and that are gone now or were built again: they are no longer what others built. */
export function changedComponentProblems(
  release: string,
  then: KeptComponents,
  now: KeptComponents,
  marks: FingerprintMarks,
): readonly string[] {
  const folders = new Set(Object.keys(marks).map(folderOf));
  return Object.entries(then)
    .filter(([path, hash]) => folders.has(folderOf(path)) && now[path] !== hash)
    .map(([path]) => {
      const is = now[path] === undefined ? "is gone" : "is another build now";
      return `${path} ${is}: take the file of ${release} back (git checkout ${release} -- ${path})`;
    });
}
