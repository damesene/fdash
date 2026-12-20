import { type CoreClientError, errorReason } from "@fdash/web-core";
import type { TFunction } from "i18next";

/** A failed core call in the user's language, from its error code (brief 11.10), never the server's text. */
export function errorText(t: TFunction, error: CoreClientError): string {
  return t(`errors.${errorReason(error)}`);
}
