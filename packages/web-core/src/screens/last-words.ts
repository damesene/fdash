import type { ErrorBody } from "@fdash-app/contracts";
import type { CoreClientError } from "../ports/core-client.ts";
import type { Left } from "./carried.ts";
import type { ScreenNews } from "./notices.ts";

/**
 * What fdash tells of texts that nobody will store any more. Of a tab that the user closed only those that no reason stood beside,
 * as the others were seen; of a screen that went without them (`isGone`) all.
 */
export const notStored = (left: Left | undefined, isGone: boolean): readonly ScreenNews[] =>
  (left?.unstored() ?? [])
    .filter(({ draft, isWaiting }) => isGone || (isWaiting && draft.problem === undefined))
    .map(({ label, draft: { value, problem } }) => ({
      kind: "notStored",
      label,
      text: String(value),
      ...(problem === undefined ? {} : { problem }),
    }));

/** Why a screen could not be opened, as the core says it. */
export const errorBody = (error: CoreClientError): ErrorBody =>
  error.kind === "api"
    ? { ...error, message: error.message }
    : { code: "PROTOCOL_ERROR", message: error.message };
