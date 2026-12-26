import type { ErrorBody } from "@fdash-app/contracts";
import type { CoreClientError } from "../ports/core-client.ts";
import type { Left } from "./carried.ts";
import type { ScreenNews } from "./notices.ts";

/** What fdash tells of texts that nobody will store any more: those that no reason stood beside. */
export const notStored = (left: Left | undefined): readonly ScreenNews[] =>
  (left?.unstored() ?? [])
    .filter(({ draft, isWaiting }) => isWaiting && draft.problem === undefined)
    .map(({ label, draft }) => ({ kind: "notStored", label, text: String(draft.value) }));

/** Why a screen could not be opened, as the core says it. */
export const errorBody = (error: CoreClientError): ErrorBody =>
  error.kind === "api"
    ? { ...error, message: error.message }
    : { code: "PROTOCOL_ERROR", message: error.message };
