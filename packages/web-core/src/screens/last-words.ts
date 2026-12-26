import type { ErrorBody } from "@fdash-app/contracts";
import type { CoreClientError } from "../ports/core-client.ts";
import { carriedText, type Left } from "./carried.ts";
import type { HandedOver } from "./leaving.ts";
import type { ScreenNews } from "./notices.ts";
import type { ScreenView } from "./screen-view.ts";

/**
 * What fdash tells of texts that nobody will store any more. Of a tab that the user closed only those that no reason stood beside,
 * as the others were seen; of a screen that went without them (`isGone`) all.
 */
const notStored = (left: Left | undefined, isGone: boolean): readonly ScreenNews[] =>
  (left?.unstored() ?? [])
    .filter(({ draft, isWaiting }) => isGone || (isWaiting && draft.problem === undefined))
    .map(({ label, draft: { value, problem } }) => ({
      kind: "notStored",
      label,
      text: String(value),
      ...(problem === undefined ? {} : { problem }),
    }));

/** What fdash tells of a screen that nobody sees any more. */
export class LastWords {
  /** Its plugin went, not its tab. */
  #isGone = false;
  /** The last notice that the user could read before the tab was closed. */
  #seen = 0;

  /** Nobody sees it from now on; `view`: what the user saw last. */
  closing(isGone: boolean, view: ScreenView | undefined): void {
    this.#isGone = isGone;
    this.#seen = view?.notices.at(-1)?.n ?? 0;
  }

  /** `view`: as it was in the end; `left`: with what was typed. */
  of(view: ScreenView | undefined, left: Left | undefined): readonly ScreenNews[] {
    const unseen = view?.notices.filter(({ n }) => n > this.#seen) ?? [];
    return [...unseen, ...notStored(left, this.#isGone)];
  }
}

/**
 * What a session that ended left, for the window that opens the screen anew. Only a text with a sure place goes back into its field
 * there; one that waited for its record, or was there when a session ended before, is told.
 */
export function typedOf(left: Left | undefined): HandedOver {
  const unstored = left?.unstored() ?? [];
  const isSure = ({ mayReturn, ahead }: (typeof unstored)[number]) => mayReturn && ahead === undefined;
  const notices = left?.view.notices ?? [];
  const last = notices.at(-1)?.n ?? 0;
  const told = notStored({ view: { notices }, unstored: () => unstored.filter((one) => !isSure(one)) }, true);
  const typed = {
    texts: unstored.filter(isSure).map(carriedText),
    notices: [...notices, ...told.map((news, index) => ({ ...news, n: last + index + 1 }))],
  };
  return typed.texts.length + typed.notices.length === 0 ? {} : { typed };
}

/** Why a screen could not be opened, as the core says it. */
export const errorBody = (error: CoreClientError): ErrorBody =>
  error.kind === "api"
    ? { ...error, message: error.message }
    : { code: "PROTOCOL_ERROR", message: error.message };
