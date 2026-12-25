import type { System } from "./gated-jobs.ts";

/**
 * A record says that a part passed with some content on some image of the runner. It is an entry of the cache of
 * GitHub Actions without a content that matters: its name says everything, and GitHub says which ref wrote it.
 */
const PREFIX = "passed";

/** The images of the runners in use, `<ImageOS>-<ImageVersion>`. */
export type Images = Readonly<Record<System, string>>;

/** The name of a record without the image, which the job adds that writes it (`.github/actions/record-pass`). */
export const recordName = (part: string, hash: string): string => `${PREFIX}-${part}-${hash}`;

export const recordKey = (name: string, image: string): string => `${name}-${image}`;

/** An entry as the API of GitHub lists it. */
export interface CacheEntry {
  readonly key: string;
  readonly ref: string;
}

/**
 * Whether the ref may say that something passed. Only who may push to the repository writes under a branch. A
 * pull request writes under `refs/pull/`, and its first commit can change the workflow to record what never ran.
 */
const isTrusted = (ref: string): boolean => ref.startsWith("refs/heads/");

/** Whether one of `entries`, which GitHub finds by a prefix, is the record `key` of somebody trusted. */
export const provesPass = (entries: readonly CacheEntry[], key: string): boolean =>
  entries.some((entry) => entry.key === key && isTrusted(entry.ref));

/** Reads an answer of the API; throws when it is not one. */
export function parseEntries(answer: unknown): readonly CacheEntry[] {
  if (typeof answer !== "object" || answer === null || !("actions_caches" in answer))
    throw new Error("The answer lists no caches");
  const { actions_caches: listed } = answer;
  if (!Array.isArray(listed)) throw new Error("The answer lists no caches");
  return listed.map((entry: unknown) => {
    if (typeof entry !== "object" || entry === null || !("key" in entry) || !("ref" in entry))
      throw new Error("A cache has no key or ref");
    if (typeof entry.key !== "string" || typeof entry.ref !== "string")
      throw new Error("A cache has no key or ref");
    return { key: entry.key, ref: entry.ref };
  });
}
