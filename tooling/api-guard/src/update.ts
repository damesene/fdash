import { compareShapes } from "./compare-shapes.ts";
import {
  type CurrentApi,
  type Fingerprint,
  leftOver,
  type StoredFingerprint,
  versionProblem,
} from "./judge.ts";

export interface Update {
  /** The fingerprint to write; none when the committed one is right. */
  readonly write?: Fingerprint;
  /** Versions whose fingerprints go: no release had them. */
  readonly remove: readonly string[];
}

/**
 * What makes the fingerprints those of the sources. `release` marks the current version as part of that release.
 * Throws when a released version would change or the version has to rise first: a release is a promise.
 */
export function updateOf(api: CurrentApi, stored: readonly StoredFingerprint[], release?: string): Update {
  const problem = versionProblem(api, stored);
  if (problem !== undefined) throw new Error(problem);
  const recorded = stored.find(({ fingerprint }) => fingerprint.version === api.version)?.fingerprint;
  const remove = leftOver(api, stored).map(({ fingerprint }) => fingerprint.version);
  if (recorded !== undefined && recorded.released !== null) {
    if (compareShapes(recorded.shape, api.shape).length > 0)
      throw new Error(
        `The ${api.title} ${api.version} is part of ${recorded.released}, so its fingerprint stays as it is.`,
      );
    return { remove };
  }
  return { write: { version: api.version, released: release ?? null, shape: api.shape }, remove };
}
