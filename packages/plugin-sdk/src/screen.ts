/**
 * Screens that fdash draws from a description (ADR-0050), so that they need no web page. A plugin's server entry gives
 * them to `definePlugin({ screens })`; their code runs there.
 */
export type { FrameJob } from "@fdash-app/contracts";
export type { ButtonOptions, ButtonPart } from "./screen/button.ts";
export type { FieldOptions, TextFieldOptions } from "./screen/fields.ts";
export type { FilterChoice } from "./screen/filter.ts";
export type { Part, Parts } from "./screen/part.ts";
export {
  type PlanState,
  type ScreenContext,
  type ScreenDefinition,
  type ScreenItem,
  type ScreenKv,
  screen,
  type View,
} from "./screen/screen.ts";
export type { ScreenTask } from "./screen/screen-tasks.ts";
export type {
  Cell,
  Column,
  EmptyTable,
  NumberColumn,
  RequiredNumberColumn,
  RowGroup,
  Rows,
  TableOptions,
  TextColumn,
} from "./screen/table-options.ts";
export { type Card, type Details, type Fact, type Snippet, ui } from "./screen/ui.ts";
export { fileKey } from "./task-path.ts";
