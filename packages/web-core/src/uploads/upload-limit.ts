import type { CoreClientError } from "../ports/core-client.ts";

/** A file of an upload that is larger than the server takes, and the limit (m6-plan item 10). */
export interface TooLargeUpload {
  /** Its index among the upload's files; absent when the server did not name it. */
  readonly index?: number;
  readonly maxBytes: number;
}

/**
 * The first file larger than `maxBytes` (the server's `uploads.maxFileMegabytes`, from `GET /me`),
 * so the app refuses the upload before sending anything; `undefined` when every file fits or the
 * limit is not known yet (the server refuses then).
 */
export function firstTooLarge(
  sizes: readonly number[],
  maxBytes: number | undefined,
): TooLargeUpload | undefined {
  if (maxBytes === undefined) return undefined;
  const index = sizes.findIndex((size) => size > maxBytes);
  return index < 0 ? undefined : { index, maxBytes };
}

/** The server's refusal of a file larger than uploads allow (`VALIDATION_ERROR`, reason `tooLarge`). */
export function tooLargeRefusal(error: CoreClientError): TooLargeUpload | undefined {
  if (error.kind !== "api" || error.code !== "VALIDATION_ERROR") return undefined;
  const details = error.details;
  if (details?.reason !== "tooLarge" || typeof details.maxBytes !== "number") return undefined;
  return typeof details.index === "number"
    ? { index: details.index, maxBytes: details.maxBytes }
    : { maxBytes: details.maxBytes };
}
