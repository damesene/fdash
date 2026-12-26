import type { ScreenElement } from "@fdash-app/contracts";
import { childrenOf, elementOf, type ScreenDescription } from "./description.ts";
import { showsNotes, standBeside } from "./room.ts";

/**
 * How the parts beside each other stand (ADR-0050): the author gives a list, and fdash makes bars of buttons and a grid of
 * fields from it. Every user interface arranges a screen by these functions, so it reads the same on all of them.
 */
export type Block =
  | {
      readonly kind: "one";
      readonly id: string /** It takes the height that is left. */;
      readonly fills: boolean;
    }
  /** Buttons and links that follow each other: a bar. */
  | { readonly kind: "buttons"; readonly ids: readonly string[] }
  /** Fields that follow each other: a grid with as many columns as fit. */
  | { readonly kind: "fields"; readonly ids: readonly string[] };

const RUN_OF: Partial<Record<ScreenElement["type"], "buttons" | "fields">> = {
  button: "buttons",
  link: "buttons",
  textField: "fields",
  select: "fields",
  checkbox: "fields",
};

/** `isTop`: the list is the screen itself or a side of its split, where a split takes the height that is left, and so does a
 * table with nothing after it; another one is as high as its rows. */
export function blocksOf(
  screen: ScreenDescription,
  ids: readonly string[],
  isTop: boolean,
): readonly Block[] {
  const blocks: Block[] = [];
  const standHere = ids.filter(
    (id) => !["footer", "dialog", undefined].includes(screen.elements.get(id)?.type),
  );
  for (const id of ids) {
    const element = screen.elements.get(id);
    // Something this fdash does not know, or that stands elsewhere.
    if (element === undefined || element.type === "footer" || element.type === "dialog") continue;
    const kind = RUN_OF[element.type];
    const last = blocks.at(-1);
    if (kind === undefined || isLong(element))
      blocks.push({
        kind: "one",
        id,
        fills: isTop && (element.type === "split" || (element.type === "table" && standHere.at(-1) === id)),
      });
    else if (last?.kind === kind) blocks[blocks.length - 1] = { kind, ids: [...last.ids, id] };
    else blocks.push({ kind, ids: [id] });
  }
  return blocks;
}

export const idsOfBlocks = (blocks: readonly Block[]): readonly string[] =>
  blocks.flatMap((block) => (block.kind === "one" ? [block.id] : block.ids));

/** A text of several lines wants the whole width. */
const isLong = (element: ScreenElement) => element.type === "textField" && element.multiline === true;

export interface ArrangedScreen {
  readonly blocks: readonly Block[];
  readonly footer: string | undefined;
  /** The dialog in front of everything: the last one described. */
  readonly dialog: string | undefined;
  /** The one button of the whole screen that is drawn as the main one. */
  readonly primary: string | undefined;
}

export function arranged(screen: ScreenDescription): ArrangedScreen {
  const ids = elementOf(screen, "root", "screen")?.children ?? [];
  const last = (type: "footer" | "dialog") => ids.findLast((id) => screen.elements.get(id)?.type === type);
  const dialog = last("dialog");
  return {
    blocks: blocksOf(screen, ids, true),
    footer: last("footer"),
    dialog,
    primary: primaryNow(screen, ids, dialog),
  };
}

/** One main button at a time: of the open dialog, else of the details, else of the footer, else of the rest. */
function primaryNow(screen: ScreenDescription, ids: readonly string[], dialog: string | undefined) {
  if (dialog !== undefined) return primaryIn(screen, [dialog]);
  const split = ids.map((id) => elementOf(screen, id, "split")).find((one) => one !== undefined);
  const footers = ids.filter((id) => screen.elements.get(id)?.type === "footer");
  return (
    primaryIn(screen, split?.details?.children ?? []) ?? primaryIn(screen, footers) ?? primaryIn(screen, ids)
  );
}

/** The details lie over the rest of the screen: its footer is not shown either, as its buttons mean what is covered. */
export function isCovered(screen: ScreenDescription, widthInRem: number): boolean {
  const ids = elementOf(screen, "root", "screen")?.children ?? [];
  return !standBeside(widthInRem) && ids.some((id) => elementOf(screen, id, "split")?.details?.open === true);
}

/** The texts and the buttons of a footer; the quiet texts are left out in a narrow tab. */
export function footerParts(
  screen: ScreenDescription,
  footer: string,
  widthInRem: number,
): { readonly texts: readonly string[]; readonly buttons: readonly string[]; readonly isNarrow: boolean } {
  const parts = (elementOf(screen, footer, "footer")?.children ?? []).flatMap(
    (id) => screen.elements.get(id) ?? [],
  );
  const isNote = (part: ScreenElement) => part.type === "text" && part.style === "quiet";
  const isNarrow = !showsNotes(widthInRem);
  const texts = parts.filter((part) => part.type !== "button" && !(isNarrow && isNote(part)));
  return {
    texts: texts.map(({ id }) => id),
    buttons: parts.filter(({ type }) => type === "button").map(({ id }) => id),
    isNarrow,
  };
}

/** The cards that the keys 1 to 9 choose from: the first ones of the open dialog, else of the details, else of the screen. */
export function numberedCards(screen: ScreenDescription): string | undefined {
  const ids = elementOf(screen, "root", "screen")?.children ?? [];
  const { dialog } = arranged(screen);
  if (dialog !== undefined) return cardsIn(screen, [dialog]);
  const details = ids.flatMap((id) => elementOf(screen, id, "split")?.details?.children ?? []);
  return cardsIn(screen, details) ?? cardsIn(screen, ids);
}

function cardsIn(screen: ScreenDescription, ids: readonly string[]): string | undefined {
  for (const id of ids) {
    const element = screen.elements.get(id);
    if (element?.type === "cards") return element.disabled === true ? undefined : id;
    const inside = element === undefined ? undefined : cardsIn(screen, childrenOf(element));
    if (inside !== undefined) return inside;
  }
  return undefined;
}

function primaryIn(screen: ScreenDescription, ids: readonly string[]): string | undefined {
  for (const id of ids) {
    const element = screen.elements.get(id);
    if (element === undefined) continue;
    if (element.type === "button" && element.style === "primary") return id;
    const inside = primaryIn(screen, childrenOf(element));
    if (inside !== undefined) return inside;
  }
  return undefined;
}

/**
 * The button that Enter in a field presses: the main one of the nearest part around it, and of nothing outside a dialog.
 * `undefined` when there is none, or when it cannot be pressed.
 */
export function buttonOfEnter(screen: ScreenDescription, field: string): string | undefined {
  const parents = parentsOf(screen);
  for (let at = parents.get(field); at !== undefined; at = parents.get(at)) {
    const element = screen.elements.get(at);
    const button = element === undefined ? undefined : primaryIn(screen, childrenOf(element));
    if (button !== undefined) return isPressable(screen, button) ? button : undefined;
    if (element?.type === "dialog") return undefined;
  }
  return undefined;
}

export function isPressable(screen: ScreenDescription, id: string): boolean {
  const button = elementOf(screen, id, "button");
  return button !== undefined && button.disabled !== true && button.busy !== true;
}

function parentsOf({ elements }: ScreenDescription): ReadonlyMap<string, string> {
  const parents = new Map<string, string>();
  for (const element of elements.values()) for (const id of childrenOf(element)) parents.set(id, element.id);
  return parents;
}
