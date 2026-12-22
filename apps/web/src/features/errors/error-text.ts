import { type CoreClientError, type ErrorReason, errorReason } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { CoreCallError } from "../core-call.ts";

/** An error reason (a core error code, or why the core could not be reached) in the user's language. */
export function reasonText(t: TFunction, reason: ErrorReason): string {
  return t(`errors.${reason}`);
}

/** A failed core call in the user's language, from its error code (brief 11.10), never the server's text. */
export function errorText(t: TFunction, error: CoreClientError): string {
  return reasonText(t, errorReason(error));
}

/**
 * A failed query or mutation (TanStack Query rejects with an `Error`) in the user's language: a
 * {@link CoreCallError} by its code; anything else is a bug and shown as an unexpected answer, never
 * by its own text (R-W3).
 */
export function failureText(t: TFunction, error: unknown): string {
  return error instanceof CoreCallError ? errorText(t, error.error) : t("errors.protocol");
}
