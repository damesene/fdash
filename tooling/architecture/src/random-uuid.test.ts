import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Linter, type Linter as LinterTypes } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

/**
 * Random ids come from one abstraction (decisions-log 2026-12-21): `crypto.randomUUID` is missing
 * outside a secure context, so only `apps/web/src/infrastructure/random-uuid.ts` may read it. The
 * rule is the `no-restricted-properties` block of `eslint.config.mjs`, run on probes.
 */

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const IMPLEMENTATION = "apps/web/src/infrastructure/random-uuid.ts";

function isConfig(value: unknown): value is LinterTypes.Config {
  return typeof value === "object" && value !== null;
}

/** The block of `eslint.config.mjs` that restricts `randomUUID`. */
async function randomUuidBlock(): Promise<LinterTypes.Config> {
  const module: unknown = await import(pathToFileURL(join(repo, "eslint.config.mjs")).href);
  const config: unknown = isConfig(module) && "default" in module ? module.default : undefined;
  const block = (Array.isArray(config) ? config : [])
    .filter(isConfig)
    .find((entry) => entry.rules !== undefined && "no-restricted-properties" in entry.rules);
  if (block === undefined) throw new Error("eslint.config.mjs has no no-restricted-properties block");
  return block;
}

const block = await randomUuidBlock();
const parse: LinterTypes.Config = {
  files: ["**/*.ts", "**/*.tsx"],
  languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
};

function lint(file: string, code: string): string[] {
  const linter = new Linter({ configType: "flat", cwd: repo });
  return linter
    .verify(code, [parse, block], { filename: join(repo, file) })
    .map((message) => message.ruleId ?? "parse");
}

const VIOLATIONS = [
  "export const id = crypto.randomUUID();",
  "export const id = globalThis.crypto.randomUUID();",
  "export const id = self.crypto.randomUUID();",
  "export const id = window.crypto?.randomUUID();",
  'export const id = crypto["randomUUID"]();',
  "const { randomUUID } = crypto; export const id = randomUUID();",
];

describe("random ids", () => {
  it.each(VIOLATIONS)("fails on %s in the web app", (code) => {
    expect(lint("apps/web/src/features/probe.ts", code)).toEqual(["no-restricted-properties"]);
  });

  it("fails in web-core, the plugin host and plugins too", () => {
    const code = VIOLATIONS[0] ?? "";
    for (const file of [
      "packages/web-core/src/probe.ts",
      "apps/plugin-host/src/probe.ts",
      "plugins/archive-zip/src/probe.ts",
      "apps/web/src/ui/probe.tsx",
    ]) {
      expect(lint(file, code), file).toEqual(["no-restricted-properties"]);
    }
  });

  it("allows the one implementation and calls of the abstraction", () => {
    expect(lint(IMPLEMENTATION, "export const id = crypto.randomUUID();")).toEqual([]);
    expect(lint("apps/web/src/features/probe.ts", "export const id = platform.newId();")).toEqual([]);
  });
});
