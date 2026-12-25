import { compareShapes, knownChanges } from "./compare-shapes.ts";
import {
  type CurrentApi,
  type Fingerprint,
  lastReleased,
  leftOver,
  listed,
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
 * The last released fingerprint written as the sources are now, when an upgrade of zod or TypeScript changed only the
 * notation. Throws when a rule finds a change, as then more than the notation is another. A difference that no rule
 * knows passes, so its author must have read it.
 */
export function renotedOf(api: CurrentApi, stored: readonly StoredFingerprint[]): Fingerprint | undefined {
  const last = lastReleased(stored);
  if (last === undefined) return undefined;
  const changes = knownChanges(last.shape, api.shape);
  if (changes.length > 0)
    throw new Error(
      `The ${api.title} changed since ${last.version} by more than its notation:\n${listed(changes)}\nIf nothing else was changed, schema-reader.ts has to write the new notation in the old way.`,
    );
  return { ...last, shape: api.shape };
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
