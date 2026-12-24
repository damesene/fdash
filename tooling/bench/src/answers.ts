import { createHash } from "node:crypto";
import type { DirectoryListingDto } from "@fdash-app/contracts";
import type { TimedResponse } from "./api-client.ts";
import type { ScenarioResult } from "./result-schema.ts";

/**
 * What a core answered in one scenario, compared between repetitions and between cores: a core that
 * leaves something out must not win by it. Times and ids differ in every run and are left out.
 */
export type Answer = NonNullable<ScenarioResult["answer"]>;

const EXCERPT_LENGTH = 2_000;

export function answerOf(values: readonly unknown[]): Answer {
  const text = JSON.stringify(values, sortedKeys);
  return { digest: createHash("sha256").update(text).digest("hex"), excerpt: text.slice(0, EXCERPT_LENGTH) };
}

/** Members in the order of their names: their order says nothing. */
function sortedKeys(_key: string, value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** Where two answers first differ, for the message of a failure. */
export function difference(expected: Answer, actual: Answer): string {
  const [a, b] = [expected.excerpt, actual.excerpt];
  let at = 0;
  while (at < Math.max(a.length, b.length) && a[at] === b[at]) at += 1;
  if (at >= EXCERPT_LENGTH) return `after the first ${EXCERPT_LENGTH} characters`;
  const from = Math.max(0, at - 40);
  return `expected '${a.slice(from, at + 40)}', got '${b.slice(from, at + 40)}'`;
}

/**
 * A listing without the times of the files. The entries stand in the order of their names, because
 * the API promises none, and the encoding counts: a core that does not compress saves that work.
 */
export function listingAnswer({ value, encoding }: TimedResponse<DirectoryListingDto>): unknown {
  const entries = value.entries.map(({ mtimeMs: _, ...entry }) => entry);
  entries.sort((a, b) => (a.displayName < b.displayName ? -1 : 1));
  return { encoding: encoding ?? "none", path: value.path, complete: value.complete, entries };
}
