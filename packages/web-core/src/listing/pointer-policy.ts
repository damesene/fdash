/**
 * The mouse in a file list (owner decision 2026-12-20, brief 11.6), as a pure policy: pointer
 * presses, moves and releases in, intents out. The app feeds it what the list reports and runs the
 * intents (workspace actions, commands by id, the context menu at a point); components hold no
 * conditions on the mode. Fingers keep their own rules (`touch-interaction.ts`).
 *
 * `totalCommander` (the default setting):
 * - left click moves the cursor only; Ctrl+click toggles the mark; Shift+click marks the range
 *   from the cursor (as in Windows Explorer);
 * - right click toggles the mark of the row under the pointer and moves the cursor there;
 * - the right button held and dragged over rows paints marks: the first row's state decides
 *   whether the whole drag marks or unmarks;
 * - the right button held {@link RIGHT_HOLD_MENU_MS} without moving opens the context menu at the
 *   pointer for that row: on the selection when the row is marked, else on the row alone;
 * - Ctrl+right press opens the context menu at once at the pointer, marking nothing (owner decision
 *   2026-12-21); the setting "Right button" ({@link RightButton}) can swap the two: a plain
 *   right press opens the menu and Ctrl+right press marks (painting and holding as above).
 *
 * `standard` (Explorer): a left click selects that row only, Ctrl and Shift extend; a right click
 * selects an unmarked row alone and opens the context menu at once.
 *
 * In both, a middle click on a folder row opens it in a new background tab (the app runs
 * `entry.openInNewTab` after the intent's actions put the cursor there).
 */
import type { UserSettingsDto } from "@fdash-app/contracts";
import { MOUSE_HOLD_SLOP_PX, RIGHT_HOLD_MENU_MS } from "../gestures/gesture-constants.ts";
import type { FolderData } from "../tab-kinds/folder/index.ts";
import { sameName, type WorkspaceAction } from "../workspace/workspace-state.ts";
import { clickRow } from "./interaction.ts";
import { isFolder, type Row, rangeNames } from "./listing-view.ts";

/** The setting "Mouse selection". */
export type MouseSelection = "totalCommander" | "standard";

/**
 * The setting "Right button" (Total Commander mode only, owner decision 2026-12-21):
 * `marks`: a right press marks, Ctrl+right press opens the menu (the default); `menu`: a right
 * press opens the menu, Ctrl+right press marks.
 */
export type RightButton = "marks" | "menu";

/** The mouse settings the policy reads. */
export interface MouseSettings {
  readonly selection: MouseSelection;
  readonly rightButton: RightButton;
}

/** Them among the user's settings. */
export function mouseSettings(
  settings: Pick<UserSettingsDto, "mouseSelection" | "rightButton">,
): MouseSettings {
  return { selection: settings.mouseSelection, rightButton: settings.rightButton };
}

/** Mouse buttons as `PointerEvent.button` numbers them. */
export const MOUSE_BUTTON = { left: 0, middle: 1, right: 2 } as const;

/** A press, move or release of a mouse button in a file list. */
export interface ListPointer {
  /** The row under the pointer, or `null` (blank space under the rows, the header). */
  readonly index: number | null;
  readonly button: number;
  /** Ctrl (or Command on macOS) was held. */
  readonly ctrl: boolean;
  /** Position in CSS pixels from the viewport's left and top edges. */
  readonly x: number;
  readonly y: number;
  /** Time in milliseconds (any monotonic clock). */
  readonly time: number;
}

/** What a context menu acts on: the selection (or the cursor row without one), or the cursor row alone. */
export type MenuScope = "selection" | "cursor";

/**
 * What the app does:
 * - `actions`: dispatch the workspace actions;
 * - `menu`: dispatch the actions, then open the file context menu at `x`, `y` acting on `scope`;
 * - `openInNewTab`: dispatch the actions (the cursor goes to the folder), then run `entry.openInNewTab`.
 */
export type PointerIntent =
  | { readonly kind: "actions"; readonly actions: readonly WorkspaceAction[] }
  | {
      readonly kind: "menu";
      readonly actions: readonly WorkspaceAction[];
      readonly x: number;
      readonly y: number;
      readonly scope: MenuScope;
    }
  | { readonly kind: "openInNewTab"; readonly actions: readonly WorkspaceAction[] };

/** A right button held on a row (Total Commander mode). */
export interface RightPress {
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly time: number;
  /** Whether a paint marks or unmarks: decided by the first row's state. */
  readonly paint: "add" | "remove";
  /** The last row painted; `null` until the pointer left the first row. */
  readonly painted: number | null;
  /** Moved beyond {@link MOUSE_HOLD_SLOP_PX}: no menu any more. */
  readonly moved: boolean;
  /** The menu opened: releasing the button does nothing more. */
  readonly menuShown: boolean;
}

/** The policy's memory between events: the right button held, if any. */
export interface PointerState {
  readonly right: RightPress | null;
}

export const IDLE_POINTER: PointerState = { right: null };

export interface PointerStep {
  readonly state: PointerState;
  readonly intent: PointerIntent | null;
}

const NOTHING: PointerStep = { state: IDLE_POINTER, intent: null };

const isMarked = (folder: FolderData, row: Row) => folder.selection.some((name) => sameName(name, row.name));
const cursorTo = (row: Row): WorkspaceAction => ({ type: "setCursor", name: row.name });
const actions = (list: readonly WorkspaceAction[]): PointerIntent => ({ kind: "actions", actions: list });

/** What the context menu acts on when opened on `row` (and for Shift+F10 on the cursor row). */
export function menuScopeFor(folder: FolderData, row: Row | undefined): MenuScope {
  return row === undefined || folder.selection.length === 0 || isMarked(folder, row) ? "selection" : "cursor";
}

/**
 * A left click on row `index` with its modifiers. Total Commander: a plain click moves the cursor
 * only; with Ctrl or Shift it works as in Explorer (`clickRow`). Standard: `clickRow`.
 */
export function leftClick(
  mode: MouseSelection,
  folder: FolderData,
  rows: readonly Row[],
  index: number,
  modifiers: { readonly toggle: boolean; readonly range: boolean },
): readonly WorkspaceAction[] {
  const row = rows[index];
  if (row === undefined) return [];
  if (mode === "totalCommander" && !modifiers.toggle && !modifiers.range) return [cursorTo(row)];
  return clickRow(folder, rows, index, modifiers);
}

/**
 * Whether a right press opens the menu at once rather than marking (Total Commander mode): Ctrl
 * swaps what the setting gives the plain press.
 */
function rightPressOpensMenu(rightButton: RightButton, ctrl: boolean): boolean {
  return (rightButton === "menu") !== ctrl;
}

/** A button went down in the list. */
export function pointerDown(
  mouse: MouseSettings,
  folder: FolderData,
  rows: readonly Row[],
  press: ListPointer,
): PointerStep {
  const row = press.index === null ? undefined : rows[press.index];
  if (press.button !== MOUSE_BUTTON.right || row === undefined || press.index === null) return NOTHING;
  if (mouse.selection === "standard") {
    const select: WorkspaceAction[] =
      folder.location !== null && !isMarked(folder, row)
        ? [{ type: "select", names: [row.name], mode: "replace" }]
        : [];
    return { state: IDLE_POINTER, intent: actions([...select, cursorTo(row)]) };
  }
  if (rightPressOpensMenu(mouse.rightButton, press.ctrl)) {
    // The menu at once, marks untouched; the cursor goes to the row, which a `cursor` scope acts on.
    return {
      state: IDLE_POINTER,
      intent: {
        kind: "menu",
        actions: [cursorTo(row)],
        x: press.x,
        y: press.y,
        scope: menuScopeFor(folder, row),
      },
    };
  }
  const right: RightPress = {
    index: press.index,
    x: press.x,
    y: press.y,
    time: press.time,
    paint: isMarked(folder, row) ? "remove" : "add",
    painted: null,
    moved: false,
    menuShown: false,
  };
  return { state: { right }, intent: actions([cursorTo(row)]) };
}

/**
 * The pointer moved with a button held. Moving beyond the slop ends the chance of a menu; moving to
 * another row paints marks from the last row painted (the first row included) to this one.
 */
export function pointerMove(
  state: PointerState,
  folder: FolderData,
  rows: readonly Row[],
  move: ListPointer,
): PointerStep {
  const { right } = state;
  if (right === null || right.menuShown) return { state, intent: null };
  const moved = right.moved || Math.hypot(move.x - right.x, move.y - right.y) > MOUSE_HOLD_SLOP_PX;
  const row = move.index === null ? undefined : rows[move.index];
  const from = rows[right.painted ?? right.index];
  const onNewRow = move.index !== null && move.index !== (right.painted ?? right.index);
  if (row === undefined || from === undefined || folder.location === null || !onNewRow) {
    return { state: { right: { ...right, moved } }, intent: null };
  }
  const names = rangeNames(rows, from.name, row.name);
  return {
    state: { right: { ...right, moved: true, painted: move.index } },
    intent: actions([{ type: "select", names, mode: right.paint }, cursorTo(row)]),
  };
}

/**
 * Time passed with the right button held (the app's timer, or any later event): after
 * {@link RIGHT_HOLD_MENU_MS} without moving, the context menu opens at the press.
 */
export function holdTick(
  state: PointerState,
  folder: FolderData,
  rows: readonly Row[],
  time: number,
): PointerStep {
  const { right } = state;
  if (right === null || right.moved || right.menuShown || time - right.time < RIGHT_HOLD_MENU_MS) {
    return { state, intent: null };
  }
  const row = rows[right.index];
  if (row === undefined) return NOTHING;
  return {
    state: { right: { ...right, menuShown: true } },
    intent: { kind: "menu", actions: [], x: right.x, y: right.y, scope: menuScopeFor(folder, row) },
  };
}

/** A button went up in the list. */
export function pointerUp(
  mode: MouseSelection,
  state: PointerState,
  folder: FolderData,
  rows: readonly Row[],
  release: ListPointer,
): PointerStep {
  const row = release.index === null ? undefined : rows[release.index];
  if (release.button === MOUSE_BUTTON.middle) {
    return row !== undefined && isFolder(row)
      ? { state, intent: { kind: "openInNewTab", actions: [cursorTo(row)] } }
      : { state, intent: null };
  }
  if (release.button !== MOUSE_BUTTON.right) return { state, intent: null };
  if (mode === "standard") {
    if (row === undefined) return NOTHING;
    return {
      state: IDLE_POINTER,
      intent: { kind: "menu", actions: [], x: release.x, y: release.y, scope: menuScopeFor(folder, row) },
    };
  }
  // A late timer: the press was held long enough, so this release ends a hold.
  const held = holdTick(state, folder, rows, release.time);
  if (held.intent !== null) return { state: IDLE_POINTER, intent: held.intent };
  const { right } = state;
  if (right === null || right.menuShown || right.painted !== null) return NOTHING;
  const pressed = rows[right.index];
  if (pressed === undefined || folder.location === null) return NOTHING;
  return {
    state: IDLE_POINTER,
    intent: actions([{ type: "select", names: [pressed.name], mode: "toggle" }, cursorTo(pressed)]),
  };
}
