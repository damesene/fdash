import type { ScreenElement, ScreenMessage, ScreenUserMessage } from "@fdash-app/contracts";
import type { Description, TopBanner } from "./description.ts";
import { messageOf, type Place } from "./handler-runs.ts";

/** What would be lost when it did not count, so the user has to hear of it. */
export const IS_INPUT: ReadonlySet<ScreenMessage["type"]> = new Set([
  "change",
  "submit",
  "press",
  "edit",
  "paste",
  "open",
]);

/** The text the user would lose when a message does not count. */
export const typedIn = (message: ScreenUserMessage): string | undefined =>
  (message.type === "change" || message.type === "edit") && typeof message.value === "string"
    ? message.value
    : undefined;

/** What an element is called, as far as it has a label. */
const labelOf = (element: ScreenElement | undefined) =>
  element !== undefined && "label" in element ? element.label : "";

/** Told to the author when something was dropped because an element is known by its label. */
export function relabelled(before: Description | undefined, now: Description, id: string): string {
  const [old, label] = [before, now].map((one) => labelOf(one?.elements.get(id)));
  const what = `'${old}' became '${label}' while the user used it, and what they did was dropped`;
  return `${what}. Give it a \`key\` when it is the same element with another label`;
}

/** Stands above the screen as it was before. */
export const notDrawn = (error: unknown): TopBanner => ({
  id: "problem",
  text: `The screen could not be drawn again: ${messageOf(error)}`,
});

const HAVE_ERRORS: ReadonlySet<ScreenElement["type"]> = new Set([
  "button",
  "textField",
  "checkbox",
  "select",
]);

/** Where the handler of a message belongs, when what it throws can stand there. */
export function placeOf(message: ScreenUserMessage, drawing: Description): Place | undefined {
  const { id, type } = message;
  const element = drawing.elements.get(id);
  if (type === "press" && message.row !== undefined)
    return { id, row: message.row, inRow: message.action, isButton: true };
  if (type === "edit") return { id, row: message.row, inRow: message.column, isButton: false };
  if (element === undefined || !HAVE_ERRORS.has(element.type)) return undefined;
  return { id, isButton: element.type === "button" };
}
