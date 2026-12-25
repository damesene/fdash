/** Tab kinds: what a tab can show, one folder per kind (ADR-0038). */
export { HISTORY_LIMIT } from "./folder/index.ts";
export type { OpenBesideContext } from "./open-beside.ts";
export * from "./page/index.ts";
export type { KindTab, TabIcon, TabNames } from "./tab-kind.ts";
export { isDetachable, openerOf, tabIcon, tabKeys } from "./tab-questions.ts";
export * from "./viewer/index.ts";
