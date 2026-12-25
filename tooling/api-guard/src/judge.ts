import { compareShapes } from "./compare-shapes.ts";
import type { ApiShape, Change } from "./shape.ts";
import { compareVersions, lineOf, raised } from "./versions.ts";

const UPDATE_COMMAND = "pnpm api:update";

/** A committed fingerprint: the shape of one version of an API. */
export interface Fingerprint {
  readonly version: string;
  /** The first release that has this version, `v0.9.0`; `null` while none does. Then its shape is final. */
  readonly released: string | null;
  readonly shape: ApiShape;
}

/** An API as the sources have it now. */
export interface CurrentApi {
  /** For messages: "plugin API". */
  readonly title: string;
  readonly version: string;
  /** The versions fdash serves, the current one among them. */
  readonly supported: readonly string[];
  /** Where the version is written, for messages. */
  readonly versionIn: string;
  /** Where the supported versions are written, for messages. */
  readonly supportedIn: string;
  readonly shape: ApiShape;
}

/** A fingerprint and the folder it lies in: that of a line of versions. */
export interface StoredFingerprint {
  readonly folder: string;
  readonly fingerprint: Fingerprint;
}

export const listed = (changes: readonly Change[]) =>
  changes.map(({ kind, text }) => `  ${kind}: ${text}`).join("\n");
const worst = (changes: readonly Change[]) =>
  changes.some(({ kind }) => kind === "breaking") ? "breaking" : "addition";

/** The fingerprint of the highest version that a release has. */
export function lastReleased(stored: readonly StoredFingerprint[]): Fingerprint | undefined {
  const released = stored.map(({ fingerprint }) => fingerprint).filter((each) => each.released !== null);
  return released.sort((a, b) => compareVersions(b.version, a.version))[0];
}

/** Why the sources may not have the version they name: the API changed since its last release by more than that. */
export function versionProblem(api: CurrentApi, stored: readonly StoredFingerprint[]): string | undefined {
  const last = lastReleased(stored);
  if (last === undefined) return undefined;
  const changes = compareShapes(last.shape, api.shape);
  const needed = changes.length === 0 ? last.version : raised(last.version, worst(changes));
  if (compareVersions(api.version, needed) >= 0) return undefined;
  const since = `${last.version}, which ${last.released ?? ""} has`;
  if (changes.length === 0) return `The ${api.title} is ${api.version}, lower than ${since}.`;
  return [
    `The ${api.title} changed since ${since}:`,
    listed(changes),
    `That is ${worst(changes) === "breaking" ? "a breaking change" : "an addition"}: raise the version from ${api.version} to ${needed} (${api.versionIn}), then run ${UPDATE_COMMAND}.`,
  ].join("\n");
}

/** Why the committed fingerprint is not that of the sources. */
function staleProblem(api: CurrentApi, stored: readonly StoredFingerprint[]): string | undefined {
  const recorded = stored.find(({ fingerprint }) => fingerprint.version === api.version)?.fingerprint;
  if (recorded === undefined)
    return `The ${api.title} ${api.version} has no fingerprint: run ${UPDATE_COMMAND} and commit the file.`;
  const changes = compareShapes(recorded.shape, api.shape);
  // A released one is the business of `versionProblem`.
  if (changes.length === 0 || recorded.released !== null) return undefined;
  const kind = worst(changes);
  return [
    `The ${api.title} is not what the fingerprint of ${api.version} says:`,
    listed(changes),
    `That is ${kind === "breaking" ? "a breaking change" : "an addition"}, which would need ${raised(api.version, kind)} if a release had ${api.version}. None has, so the version may stay (${api.versionIn}): if the change is meant, run ${UPDATE_COMMAND} and commit the file.`,
  ].join("\n");
}

/** Where the folders and the list of supported versions disagree. */
function folderProblems(api: CurrentApi, stored: readonly StoredFingerprint[]): readonly string[] {
  const lines = new Set(api.supported.map(lineOf));
  const folders = new Set(stored.map(({ folder }) => folder));
  const wrong = stored.filter(({ folder, fingerprint }) => lineOf(fingerprint.version) !== folder);
  const unlisted = [...folders].filter((folder) => !lines.has(folder));
  const missing = [...lines].filter((line) => !folders.has(line));
  return [
    ...wrong.map(
      ({ folder, fingerprint }) =>
        `The fingerprint of the ${api.title} ${fingerprint.version} lies in the folder '${folder}'.`,
    ),
    ...unlisted.map(
      (folder) =>
        `The ${api.title} ${folder} has a folder, but ${api.supportedIn} does not list it: delete the folder to drop the version, or list it.`,
    ),
    ...missing.map(
      (line) =>
        `The ${api.title} ${line} is listed in ${api.supportedIn}, but has no folder: remove it there to drop the version, or run ${UPDATE_COMMAND}.`,
    ),
  ];
}

/** Everything wrong with the fingerprints of an API; empty when they are those of the sources. */
export function problemsOf(api: CurrentApi, stored: readonly StoredFingerprint[]): readonly string[] {
  const own = [versionProblem(api, stored) ?? staleProblem(api, stored)];
  return [
    ...own.filter((problem) => problem !== undefined),
    ...folderProblems(api, stored),
    ...leftOver(api, stored).map(
      ({ fingerprint: { version } }) =>
        `The ${api.title} ${version} was never released and is no longer the version: run ${UPDATE_COMMAND} to delete its fingerprint.`,
    ),
  ];
}

/** Fingerprints of versions that no release had before the next one came. */
export const leftOver = (api: CurrentApi, stored: readonly StoredFingerprint[]) =>
  stored.filter(({ fingerprint }) => fingerprint.released === null && fingerprint.version !== api.version);
