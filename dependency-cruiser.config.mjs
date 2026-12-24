// Rules live in tooling/architecture/src/rules.ts (loaded through Node's type stripping) so the
// tests that prove every rule fails use exactly the same definitions.
import { BUILT_IN_MODULES, buildForbiddenRules, RESOLVE_OPTIONS } from "./tooling/architecture/src/rules.ts";

/** @type {import("dependency-cruiser").IConfiguration} */
export default {
  forbidden: buildForbiddenRules(),
  options: {
    tsPreCompilationDeps: true,
    doNotFollow: { path: "node_modules" },
    exclude: { path: "(^|/)(dist|coverage)/" },
    enhancedResolveOptions: RESOLVE_OPTIONS,
    builtInModules: BUILT_IN_MODULES,
    reporterOptions: { text: { highlightFocused: true } },
  },
};
