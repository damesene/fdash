import type { DraftProblem } from "./drafts.ts";

/** Something fdash itself has to tell about the screen; the user interface says it in the user's language. */
export type ScreenNotice = { readonly n: number } & ScreenNews;

export type ScreenNews =
  /** What was typed into `label` never reached the plugin, and the field is gone. */
  | {
      readonly kind: "notStored";
      readonly label: string;
      readonly text: string;
      readonly problem?: DraftProblem | undefined;
    }
  /** The screen ended because of something it did, and was opened again. */
  | { readonly kind: "openedAgain"; readonly reason: string }
  /** Only the first `taken` of the pasted lines counted. */
  | { readonly kind: "pasteCut"; readonly taken: number; readonly lines: number };

/** The newest are what the user can still act on. */
const MOST = 10;

export const withNews = (
  notices: readonly ScreenNotice[],
  n: number,
  news: ScreenNews,
): readonly ScreenNotice[] => [...notices, { ...news, n }].slice(-MOST);
