/** Described screens of plugins (ADR-0050): everything a user interface needs to draw one, without any drawing. */
export {
  type ArrangedScreen,
  arranged,
  type Block,
  blocksOf,
  buttonOfEnter,
  footerParts,
  idsOfBlocks,
  isCovered,
  isPressable,
  numberedCards,
} from "./arrangement.ts";
export { BlockKeys } from "./block-keys.ts";
export type { CellEditor } from "./cell-edit.ts";
export { childrenOf, elementOf, type ScreenDescription } from "./description.ts";
export {
  cellKey,
  type Draft,
  type DraftProblem,
  type DraftValue,
  type ScreenCellPlace,
  textProblem,
} from "./drafts.ts";
export { drawnName } from "./field-places.ts";
export type { HandedOver, HandOver } from "./leaving.ts";
export type { ScreenNews, ScreenNotice } from "./notices.ts";
export { OpenScreens, type ScreenPreview, type ScreenTab } from "./open-screens.ts";
export { detailsBorder, fitting, standBeside } from "./room.ts";
export { ScreenClient } from "./screen-client.ts";
export type { ScreenClientDeps } from "./screen-client-deps.ts";
export type { ScreenHost } from "./screen-host.ts";
export type { ScreenPhase, ScreenSnapshot } from "./screen-phase.ts";
export { ScreenSession } from "./screen-session.ts";
export type { ScreenView } from "./screen-view.ts";
export { buttonOfShortcut, type ScreenShortcut, shortcutOf } from "./shortcuts.ts";
export { type KeyTaken, type TableAround, TableHands } from "./table-hands.ts";
export {
  afterEdit,
  type TablePress,
  type TableShape,
  type TableStep,
  tableStep,
} from "./table-keys.ts";
export { type ColumnAway, isFitColumn, type TableRoom, tableRoom } from "./table-room.ts";
export { pastedCells, type RowClick, rowClick } from "./table-selection.ts";
export type { TableView } from "./table-view.ts";
export type { TypedAt } from "./typed-ahead.ts";
export type { UserAction } from "./user-action.ts";
