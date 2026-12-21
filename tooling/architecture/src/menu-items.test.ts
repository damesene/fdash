import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Linter, type Linter as LinterTypes } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

/**
 * Menu content is data (AGENTS.md "Layout and input", owner decision 2026-12-20): the ui-kit
 * `Menu` gets its items from web-core (`menuEntries`, commands by id), so apps/web never passes a
 * literal array as `items`. The rule is the apps/web block of `eslint.config.mjs`, run on probes.
 */

const repo = fileURLToPath(new URL("../../../", import.meta.url));

function isConfig(value: unknown): value is LinterTypes.Config {
  return typeof value === "object" && value !== null;
}

/** The block of `eslint.config.mjs` that holds the primitives rules of apps/web. */
async function appsWebBlock(): Promise<LinterTypes.Config> {
  const module: unknown = await import(pathToFileURL(join(repo, "eslint.config.mjs")).href);
  const config: unknown = isConfig(module) && "default" in module ? module.default : undefined;
  const block = (Array.isArray(config) ? config : [])
    .filter(isConfig)
    .find((entry) => Array.isArray(entry.files) && entry.files.includes("apps/web/src/**/*.tsx"));
  if (block === undefined) throw new Error("eslint.config.mjs has no apps/web block");
  return block;
}

const block = await appsWebBlock();
const parse: LinterTypes.Config = {
  files: ["**/*.ts", "**/*.tsx"],
  languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
};

function lint(file: string, code: string): string[] {
  const linter = new Linter({ configType: "flat", cwd: repo });
  return linter
    .verify(code, [parse, block], { filename: join(repo, file) })
    .map((message) => `${message.ruleId ?? "parse"}: ${message.message}`);
}

const MESSAGE =
  "no-restricted-syntax: Menu items come from web-core data (menuEntries, menuItems), never a literal list.";

describe("menu items", () => {
  it("fails on a literal array passed to Menu in apps/web", () => {
    const code = `export const A = () => <Menu label="T" items={[{ id: "a", label: "A" }]} onSelect={f} onClose={g} />;`;
    expect(lint("apps/web/src/ui/probe.tsx", code)).toEqual([MESSAGE]);
  });

  it("allows items computed from web-core data", () => {
    const code = `export const A = () => <Menu label="T" items={menuItems(t, "file", registry, context, false, keymap)} onSelect={f} onClose={g} />;`;
    expect(lint("apps/web/src/ui/probe.tsx", code)).toEqual([]);
  });

  it("leaves literal items of other components alone", () => {
    const other = `export const A = () => <ChoiceList items={[{ id: "a", label: "A" }]} />;`;
    expect(lint("apps/web/src/ui/probe.tsx", other)).toEqual([]);
  });
});
