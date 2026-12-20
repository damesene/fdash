// ESLint runs only the rules that need type information; Biome handles formatting and every other
// lint rule (see docs/adr/0001-stack-and-versions.md).
import playwright from "eslint-plugin-playwright";
import tseslint from "typescript-eslint";

// UI test selector rules (docs/testing.md): role and accessible name first, documented data-testid
// second; never CSS classes, DOM structure, XPath or visible text that is not an accessible name.
const TEXT_SELECTOR =
  "Find elements by role and accessible name, or a documented data-testid (docs/testing.md).";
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
      // Agent worktrees are full copies of the repository.
      ".claude/**",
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
        projectService: { allowDefaultProject: ["vitest.config.ts", "vitest.perf.config.ts"] },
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
    // data-testid values must be literals so tooling/architecture/src/testids.test.ts can check them against the registry.
    files: ["**/*.ts", "**/*.tsx"],
    rules: { "no-restricted-syntax": ["error", ...literalTestIds] },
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
      "no-restricted-syntax": [
        "error",
        ...literalTestIds,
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
        { selector: "Property[key.name=/^has(Not)?Text$/]", message: TEXT_SELECTOR },
        {
          selector:
            "CallExpression[callee.property.name=/^(getBy[A-Za-z]+|locator|frameLocator|filter|\\$|\\$\\$|\\$eval|\\$\\$eval)$/]",
          message: "Tests use page objects from e2e/pages; selectors live only there (docs/testing.md).",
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
