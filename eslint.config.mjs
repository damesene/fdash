// ESLint runs only the rules that need type information; Biome handles formatting and every other
// lint rule (see docs/adr/0001-stack-and-versions.md).
import playwright from "eslint-plugin-playwright";
import tseslint from "typescript-eslint";

// UI test selector rules (docs/testing.md): role and accessible name first, documented data-testid
// second; never CSS classes, DOM structure, XPath or visible text that is not an accessible name.
const TEXT_SELECTOR =
  "Find elements by role and accessible name, or a documented data-testid (docs/testing.md).";
const restrictedLocators = ["getByText", "getByTitle", "getByPlaceholder", "getByAltText"].map((type) => ({
  type,
  message: TEXT_SELECTOR,
}));

export default tseslint.config(
  {
    ignores: ["**/dist/**", "**/node_modules/**", "**/coverage/**", "**/*.mjs", "**/*.cjs", "**/*.js"],
  },
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        projectService: { allowDefaultProject: ["vitest.config.ts"] },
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
    // Page objects (e2e/pages) hold every selector and interaction of the end-to-end suite.
    files: ["e2e/**/*.ts"],
    ...playwright.configs["flat/recommended"],
    rules: {
      ...playwright.configs["flat/recommended"].rules,
      "playwright/no-raw-locators": "error",
      "playwright/no-nth-methods": "error",
      "playwright/no-restricted-locators": ["error", restrictedLocators],
    },
  },
  {
    // Specs use page objects only, never selectors.
    files: ["e2e/**/*.spec.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.property.name=/^(getBy[A-Za-z]+|locator|frameLocator|\\$|\\$\\$|\\$eval|\\$\\$eval)$/]",
          message: "Tests use page objects from e2e/pages; selectors live only there (docs/testing.md).",
        },
      ],
    },
  },
  {
    // Component tests query by role, accessible name or documented data-testid only.
    files: ["**/*.test.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.property.name=/^(querySelector|querySelectorAll|getElementsBy[A-Za-z]+|closest|(get|getAll|query|queryAll|find|findAll)By(Text|Title|PlaceholderText|AltText|DisplayValue))$/]",
          message: TEXT_SELECTOR,
        },
      ],
    },
  },
);
