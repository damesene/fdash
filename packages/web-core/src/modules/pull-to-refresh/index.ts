/**
 * Pull to refresh (brief 11.7 item 10): on a phone, pulling the shown list down at its top shows a
 * spinner that follows the finger; released past the threshold, the list is read again. The
 * public API of the module; everything else in this folder is internal (AGENTS.md "Features are
 * modules"). The gesture tracker's classification of a pull at the top of a list (`pullState`, the
 * gesture end `refresh`, `PULL_TO_REFRESH_PX`) and the command `view.refresh` are core; the module
 * draws and reacts to them.
 *
 * Removing the module: delete this folder and `apps/web/src/modules/pull-to-refresh`, the lines
 * that name `pull-to-refresh` in `modules/registry.ts` and `modules/index.ts` here and in
 * `apps/web/src/modules/registry.ts`, and the e2e specs `e2e/*-pull-to-refresh.spec.ts` with their
 * page object `e2e/pages/pull-to-refresh-spinner.ts`. `pnpm check:module-removal pull-to-refresh`
 * proves the rest.
 */

export {
  PULL_MAX_OFFSET_PX,
  PULL_REFRESHING_OFFSET_PX,
  PULL_ROTATION_DEG,
  type PullIndicatorState,
  type PullProgress,
  pullIndicator,
  pullProgress,
  pullProgressAt,
} from "./pull-progress.ts";
export { PULL_TO_REFRESH_MODULE } from "./pull-to-refresh-module.ts";
