/** Described screens of plugins (ADR-0050): everything a user interface needs to draw one, without any drawing. */
export {
  type ArrangedScreen,
  arranged,
  type Block,
  blocksOf,
  buttonOfEnter,
  footerParts,
  isCovered,
  isPressable,
  numberedCards,
} from "./arrangement.ts";
export { childrenOf, elementOf, type ScreenDescription } from "./description.ts";
export {
  cellKey,
  type Draft,
  type DraftProblem,
  type DraftValue,
  numberProblem,
  type ScreenCellPlace,
} from "./drafts.ts";
export { OpenScreens, type ScreenPreview, type ScreenTab } from "./open-screens.ts";
export { detailsBorder, fitting, isNarrowTable, standBeside } from "./room.ts";
export {
  ScreenClient,
  type ScreenClientDeps,
  type ScreenPhase,
  type ScreenSnapshot,
} from "./screen-client.ts";
export type { ScreenHost } from "./screen-host.ts";
export { ScreenSession, type ScreenView, type UserAction } from "./screen-session.ts";
export { buttonOfShortcut, type ScreenShortcut, shortcutOf } from "./shortcuts.ts";
export {
  afterEdit,
  canEdit,
  hasCellCursor,
  type TablePlace,
  type TablePress,
  type TableShape,
  type TableStep,
  tableStep,
} from "./table-keys.ts";
export { pastedCells, type RowClick, rowClick } from "./table-selection.ts";
export type { TableView } from "./table-view.ts";
