import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Linter, type Linter as LinterTypes } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

/**
 * The file-size rule (AGENTS.md "Coding conventions"): the `max-lines` block of the repository's
 * `eslint.config.mjs`, run on probes, fails on a production file or page object over 300 lines of
 * code and leaves the exempt files alone.
 */

const repo = fileURLToPath(new URL("../../../", import.meta.url));

function isConfig(value: unknown): value is LinterTypes.Config {
  return typeof value === "object" && value !== null;
}

/** The block of `eslint.config.mjs` that sets `max-lines`. */
async function maxLinesBlock(): Promise<LinterTypes.Config> {
  const module: unknown = await import(pathToFileURL(join(repo, "eslint.config.mjs")).href);
  const config: unknown = isConfig(module) && "default" in module ? module.default : undefined;
  const block = (Array.isArray(config) ? config : [])
    .filter(isConfig)
    .find((entry) => entry.rules?.["max-lines"] !== undefined);
  if (block === undefined) throw new Error("eslint.config.mjs has no max-lines block");
  return block;
}

const block = await maxLinesBlock();
/** The stricter block of the shell's hubs (B5): the one that names `app-shell.tsx`. */
const hubBlock = await (async () => {
  const module: unknown = await import(pathToFileURL(join(repo, "eslint.config.mjs")).href);
  const config: unknown = isConfig(module) && "default" in module ? module.default : undefined;
  const found = (Array.isArray(config) ? config : [])
    .filter(isConfig)
    .find(
      (entry) =>
        entry.rules?.["max-lines"] !== undefined &&
        (entry.files ?? []).flat().includes("apps/web/src/ui/app-shell.tsx"),
    );
  if (found === undefined) throw new Error("eslint.config.mjs has no max-lines block for the shell's hubs");
  return found;
})();
const parse: LinterTypes.Config = {
  files: ["**/*.ts", "**/*.tsx"],
  languageOptions: { parser: tseslint.parser },
};

/** The `max-lines` messages ESLint gives for `code` at the repository path `file`. */
function lint(file: string, code: string): string[] {
  const linter = new Linter({ configType: "flat", cwd: repo });
  return linter
    .verify(code, [parse, block, hubBlock], { filename: join(repo, file) })
    .map((message) => `${message.ruleId ?? "parse"}: ${message.message}`);
}

const code = (lines: number) =>
  Array.from({ length: lines }, (_, index) => `export const value${index} = ${index};`).join("\n");

describe("the file-size rule", () => {
  it("fails on a production file or page object over 300 lines of code", () => {
    for (const file of [
      "packages/contracts/src/probe.ts",
      "apps/web/src/ui/probe.tsx",
      "e2e/pages/probe.ts",
    ]) {
      expect(lint(file, code(301)), file).toEqual([
        "max-lines: File has too many lines (301). Maximum allowed is 300.",
      ]);
      expect(lint(file, code(300)), file).toEqual([]);
    }
  });

  it("holds the shell's hubs to 220 lines of code (B5)", () => {
    for (const file of [
      "apps/web/src/ui/app-shell.tsx",
      "apps/web/src/features/shell/use-shell-context.ts",
    ]) {
      expect(lint(file, code(221)), file).toEqual([
        "max-lines: File has too many lines (221). Maximum allowed is 220.",
      ]);
      expect(lint(file, code(220)), file).toEqual([]);
    }
  });

  it("counts neither blank lines nor comments", () => {
    const padded = `${code(300)}\n\n\n// a comment\n/* another\n   one */\n`;
    expect(lint("packages/contracts/src/probe.ts", padded)).toEqual([]);
  });

  it("exempts tests, test support, in-memory fakes and the i18n dictionaries", () => {
    for (const file of [
      "packages/contracts/src/probe.test.ts",
      "apps/web/src/ui/probe.test.tsx",
      "e2e/probe.spec.ts",
      "apps/web/src/test-support/probe.tsx",
      "packages/web-core/src/testing/probe.ts",
      "apps/web/src/i18n/en.ts",
    ]) {
      expect(lint(file, code(400)), file).toEqual([]);
    }
  });
});
