/**
 * Plugin repositories (ADR-0047): installing and updating plugins from the lists of plugins a repository offers.
 * The public API of the module; everything else in this folder is internal (AGENTS.md "Features are modules").
 *
 * Removing the module: delete this folder and `apps/web/src/modules/plugin-repositories`, the lines that name
 * `plugin-repositories` in `modules/registry.ts` and `modules/index.ts` here and in
 * `apps/web/src/modules/registry.ts`, and the e2e specs `e2e/*-plugin-repositories.spec.ts` with their page object
 * `e2e/pages/plugin-repositories-page.ts`. `pnpm check:module-removal plugin-repositories` proves the rest.
 */
export {
  type AvailableAction,
  type AvailablePlugin,
  availablePlugins,
  type InstalledOrigin,
  installedOrigin,
  updatablePlugins,
} from "./available-plugins.ts";
export { PLUGIN_REPOSITORIES_MODULE } from "./plugin-repositories-module.ts";
export { downloadProblem, misfitText, problemText, type RepositoryText } from "./repository-texts.ts";
export { type VersionChoice, type VersionChoices, versionChoices } from "./version-choices.ts";
