import { z } from "zod";
import { checkJson } from "./checked-json.ts";

/**
 * Where the user is in a viewer's page (ADR-0038): any JSON the page likes, its place and zoom say. fdash
 * keeps it with the tab and never looks into it. `null` is no state. What comes from outside goes through
 * `checkViewState`, not through this schema, which calls itself at every level.
 */
export const ViewStateSchema = z.json();
export type ViewState = z.infer<typeof ViewStateSchema>;

/** The most a state may take as JSON text in UTF-8: it is stored with the workspace on every change. */
export const VIEW_STATE_MAX_BYTES = 16 * 1024;

export type CheckedViewState =
  { readonly ok: true; readonly state: ViewState } | { readonly ok: false; readonly problem: string };

/** Checks a state where it comes in (the page's own side, fdash's side of the frame, the stored workspace). */
export function checkViewState(value: unknown): CheckedViewState {
  const checked = checkJson(value, { maxBytes: VIEW_STATE_MAX_BYTES, name: "The view state" });
  return checked.ok ? { ok: true, state: checked.value } : checked;
}
