// ESLint runs only the rules that need type information; Biome handles formatting and every other
// lint rule (see docs/adr/0001-stack-and-versions.md).
import playwright from "eslint-plugin-playwright";
import tseslint from "typescript-eslint";

// UI test selector rules (docs/testing.md): role and accessible name first, documented data-testid
// second; never CSS classes, DOM structure, XPath or visible text that is not an accessible name.
const TEXT_SELECTOR =
  "Find elements by role and accessible name, or a documented data-testid (docs/testing.md).";
/** Modules with synchronous variants that block the event loop (`readFileSync`, `execSync`, `gzipSync`, `scryptSync`). */
const SYNC_MODULES = [
  "node:fs",
  "fs",
  "node:child_process",
  "child_process",
  "node:zlib",
  "zlib",
  "node:crypto",
  "crypto",
];
const SYNC_MODULE_REGEX = "/^(node:)?(fs|child_process|zlib|crypto)$/";
const SYNC_MESSAGE =
  "Synchronous calls block every request and job: use the asynchronous API (startup code goes in main.ts).";

/**
 * The one file that calls the filesystem synchronously, for the job worker only (ADR-0039). Proven by
 * tooling/architecture/src/synchronous-calls.test.ts, also that nothing but the worker uses it.
 */
const SYNCHRONOUS_FS = "packages/adapters-node/src/vfs/synchronous-fs.ts";

/** Lines of code per file (blank lines and comments not counted). */
const MAX_LINES = { max: 300, skipBlankLines: true, skipComments: true };
/**
 * The app shell's hubs (m6-change-amplification B5): every shell feature passes through them, so
 * they stay well under the general limit and are split by meaning before they fill up.
 */
const HUB_FILES = [
  "apps/web/src/ui/app-shell.tsx",
  "apps/web/src/features/shell/use-shell.ts",
  "apps/web/src/features/shell/use-shell-context.ts",
  "apps/web/src/ui/layouts/layout-props.ts",
];
const HUB_MAX_LINES = { ...MAX_LINES, max: 220 };

const literalTestIds = [
  {
    selector:
      "JSXAttribute[name.name='data-testid'][value.type='JSXExpressionContainer']:not([value.expression.type='Literal'])",
    message: "data-testid values are string literals listed in docs/testing.md.",
  },
  {
    selector: "CallExpression[callee.property.name='getByTestId']:not([arguments.0.type='Literal'])",
    message: "data-testid values are string literals listed in docs/testing.md.",
  },
];
// The end-to-end suite never waits for real time to pass (owner decision 2026-12-22, docs/testing.md
// "Time and motion"): holds, minimum durations and delays move the page's clock (`page.clock`),
// waits are for a state. No sleep by `waitForTimeout`, a timer, or a timer in a script for the page.
// Proven by tooling/architecture/src/e2e-real-time.test.ts.
const REAL_TIME_MESSAGE =
  'e2e code never sleeps: move the page\'s clock (page.clock.runFor) or wait for a state (docs/testing.md "Time and motion").';
const noRealTime = [
  { selector: "CallExpression[callee.property.name='waitForTimeout']", message: REAL_TIME_MESSAGE },
  { selector: "Identifier[name=/^(setTimeout|setInterval)$/]", message: REAL_TIME_MESSAGE },
  { selector: "Literal[value=/\\b(setTimeout|setInterval|waitForTimeout)\\b/]", message: REAL_TIME_MESSAGE },
  {
    selector: "TemplateElement[value.raw=/\\b(setTimeout|setInterval|waitForTimeout)\\b/]",
    message: REAL_TIME_MESSAGE,
  },
];
const restrictedLocators = ["getByText", "getByTitle", "getByPlaceholder", "getByAltText"].map((type) => ({
  type,
  message: TEXT_SELECTOR,
}));

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/node_modules/**",
      "**/coverage/**",
      ".test-tmp/**",
      ".preview-data/**",
      // Cargo makes and removes folders here while the check runs.
      "rust/target/**",
      // Agent worktrees are full copies of the repository.
      ".claude/**",
      // Throwaway spikes (docs/progress/m5-spike-*.md) are outside the TypeScript project; Biome
      // still formats and lints them.
      "spikes/**",
      "**/*.mjs",
      "**/*.cjs",
      "**/*.js",
    ],
  },
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        projectService: {
          allowDefaultProject: [
            "vitest.config.ts",
            "vitest.perf.config.ts",
            "vitest.conformance.config.ts",
            "vitest.rust-plugins.config.ts",
          ],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { "@typescript-eslint": tseslint.plugin },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/await-thenable": "error",
      "@typescript-eslint/return-await": ["error", "in-try-catch"],
      "@typescript-eslint/only-throw-error": "error",
      "@typescript-eslint/switch-exhaustiveness-check": [
        "error",
        { considerDefaultExhaustiveForUnions: false, requireDefaultForNonUnion: true },
      ],
      "@typescript-eslint/no-unnecessary-type-assertion": "error",
      "@typescript-eslint/no-unsafe-argument": "error",
      "@typescript-eslint/no-unsafe-assignment": "error",
      "@typescript-eslint/no-unsafe-call": "error",
      "@typescript-eslint/no-unsafe-member-access": "error",
      "@typescript-eslint/no-unsafe-return": "error",
      "@typescript-eslint/no-base-to-string": "error",
      "@typescript-eslint/ban-ts-comment": [
        "error",
        { "ts-ignore": true, "ts-nocheck": true, "ts-expect-error": "allow-with-description" },
      ],
    },
  },

  {
    // One concept per file (AGENTS.md "Coding conventions"): a production file or page object over
    // 300 lines of code is split by meaning. Proven by tooling/architecture/src/max-lines.test.ts.
    files: ["**/*.ts", "**/*.tsx"],
    ignores: [
      // Tests read best as one file per unit under test, with every case next to its fixtures.
      "**/*.test.ts",
      "**/*.test.tsx",
      "e2e/**/*.spec.ts",
      // Test support and in-memory fakes mirror whole ports for tests; they are not shipped.
      "**/test-support/**",
      "**/src/testing/**",
      // The i18n dictionaries are data (every UI string of a locale), not code to split.
      "apps/web/src/i18n/*.ts",
    ],
    rules: { "max-lines": ["error", MAX_LINES] },
  },
  {
    files: HUB_FILES,
    rules: { "max-lines": ["error", HUB_MAX_LINES] },
  },
  {
    // Random ids come from one abstraction (decisions-log 2026-12-21): the web app's `randomUuid`
    // (`apps/web/src/infrastructure/random-uuid.ts`, reached through `Platform.newId`) and the
    // server's `IdGenerator` port. `crypto.randomUUID` is missing outside a secure context (plain
    // HTTP), so reading it anywhere else, on any object or destructured, is an error. Proven by
    // tooling/architecture/src/random-uuid.test.ts.
    files: ["**/*.ts", "**/*.tsx"],
    ignores: ["apps/web/src/infrastructure/random-uuid.ts"],
    rules: {
      "no-restricted-properties": [
        "error",
        {
          property: "randomUUID",
          message:
            "Use the id abstraction: Platform.newId (randomUuid in apps/web/src/infrastructure) or the IdGenerator port.",
        },
      ],
    },
  },
  {
    // data-testid values must be literals so tooling/architecture/src/testids.test.ts can check them against the registry.
    files: ["**/*.ts", "**/*.tsx"],
    rules: { "no-restricted-syntax": ["error", ...literalTestIds] },
  },
  {
    // Code that serves requests or runs jobs never blocks the event loop with synchronous calls, by
    // name, through a namespace or default import, or on any object. Startup in the entry points and
    // tests may (they run before or outside request handling). `new DatabaseSync()` stays allowed:
    // node:sqlite has no asynchronous API (single writer, short transactions). The job worker calls
    // the filesystem synchronously through `SYNCHRONOUS_FS` alone (ADR-0039). Placed after the
    // data-testid block because a later `no-restricted-syntax` replaces an earlier one.
    files: [
      "apps/server/src/**/*.ts",
      "apps/worker/src/**/*.ts",
      "apps/plugin-host/src/**/*.ts",
      "apps/desktop/src/**/*.ts",
      "packages/core-api/src/**/*.ts",
      "packages/adapters-node/src/**/*.ts",
      "packages/job-runtime/src/**/*.ts",
    ],
    ignores: ["**/*.test.ts", "**/test-support/**", "apps/*/src/main.ts", SYNCHRONOUS_FS],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ group: SYNC_MODULES, importNamePattern: "Sync$", message: SYNC_MESSAGE }] },
      ],
      "no-restricted-syntax": [
        "error",
        ...literalTestIds,
        {
          selector: `ImportDeclaration[source.value=${SYNC_MODULE_REGEX}] > :matches(ImportNamespaceSpecifier, ImportDefaultSpecifier)`,
          message:
            "Import functions by name (node:fs/promises, node:child_process, ...) so the sync check sees them.",
        },
        {
          selector: "CallExpression > MemberExpression.callee[property.name=/Sync$/]",
          message: SYNC_MESSAGE,
        },
      ],
    },
  },
  {
    // Page objects (e2e/pages) hold every selector and interaction of the end-to-end suite.
    files: ["e2e/**/*.ts"],
    ...playwright.configs["flat/recommended"],
    rules: {
      ...playwright.configs["flat/recommended"].rules,
      "playwright/no-raw-locators": "error",
      "playwright/no-nth-methods": "error",
      "playwright/no-restricted-locators": ["error", restrictedLocators],
      // Page objects assert through `expect...` methods (expectCursor, expectFolder, ...).
      "playwright/expect-expect": ["warn", { assertFunctionPatterns: ["^expect", "\\.expect[A-Z]\\w*$"] }],
      "playwright/no-wait-for-timeout": "error",
      "no-restricted-syntax": [
        "error",
        ...literalTestIds,
        ...noRealTime,
        { selector: "Property[key.name=/^has(Not)?Text$/]", message: TEXT_SELECTOR },
      ],
    },
  },
  {
    // Specs use page objects only, never selectors.
    files: ["e2e/**/*.spec.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...literalTestIds,
        ...noRealTime,
        { selector: "Property[key.name=/^has(Not)?Text$/]", message: TEXT_SELECTOR },
        {
          selector:
            "CallExpression[callee.property.name=/^(getBy[A-Za-z]+|locator|frameLocator|filter|\\$|\\$\\$|\\$eval|\\$\\$eval)$/]",
          message: "Tests use page objects from e2e/pages; selectors live only there (docs/testing.md).",
        },
      ],
    },
  },
  // The app builds its UI from ui-kit primitives only (AGENTS.md "Styling"), so a change is made
  // once. It must stay before the `**/*.test.tsx` block (a later `no-restricted-syntax` replaces
  // an earlier one).
  {
    files: ["apps/web/src/**/*.tsx"],
    ignores: ["**/*.test.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...literalTestIds,
        {
          selector: "JSXOpeningElement[name.name='button']",
          message: "Use Button, IconButton, ToolbarButton or Menu from @fdash-app/ui-kit.",
        },
        {
          selector: "JSXOpeningElement[name.name='dialog']",
          message: "Use Dialog or Sheet from @fdash-app/ui-kit.",
        },
        {
          selector:
            "JSXOpeningElement[name.name='input'] > JSXAttribute[name.name='type'][value.value='button']",
          message: "Use Button from @fdash-app/ui-kit.",
        },
        {
          selector: "JSXAttribute[name.name='role'][value.value='menu']",
          message: "Use Menu from @fdash-app/ui-kit.",
        },
        {
          // Menu content is data from web-core (`menuEntries`, commands by id), never listed in a
          // component. Proven by tooling/architecture/src/menu-items.test.ts.
          selector:
            "JSXOpeningElement[name.name='Menu'] > JSXAttribute[name.name='items'] > JSXExpressionContainer > ArrayExpression",
          message: "Menu items come from web-core data (menuEntries, menuItems), never a literal list.",
        },
      ],
    },
  },
  {
    // Component tests query by role, accessible name or documented data-testid only: no text queries
    // (also when destructured from render()), no DOM queries and no walking the DOM tree.
    files: ["**/*.test.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...literalTestIds,
        {
          selector:
            "Identifier[name=/^(get|getAll|query|queryAll|find|findAll)By(Text|Title|PlaceholderText|AltText|DisplayValue)$/]",
          message: TEXT_SELECTOR,
        },
        {
          selector:
            "MemberExpression[property.name=/^(container|baseElement|querySelector|querySelectorAll|getElementsBy[A-Za-z]+|closest|children|childNodes|firstChild|lastChild|firstElementChild|lastElementChild|parentElement|parentNode|nextSibling|previousSibling|nextElementSibling|previousElementSibling|className|classList)$/]",
          message: TEXT_SELECTOR,
        },
      ],
    },
  },
);
