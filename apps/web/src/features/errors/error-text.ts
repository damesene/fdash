import { type CoreClientError, errorReason } from "@fdash/web-core";
import type { TFunction } from "i18next";
import { CoreCallError } from "../core-call.ts";

/** A failed core call in the user's language, from its error code (brief 11.10), never the server's text. */
export function errorText(t: TFunction, error: CoreClientError): string {
  return t(`errors.${errorReason(error)}`);
}

/**
 * A failed query or mutation (TanStack Query rejects with an `Error`) in the user's language: a
 * {@link CoreCallError} by its code; anything else is a bug and shown as an unexpected answer, never
 * by its own text (R-W3).
 */
export function failureText(t: TFunction, error: unknown): string {
  return error instanceof CoreCallError ? errorText(t, error.error) : t("errors.protocol");
}
