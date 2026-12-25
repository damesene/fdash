import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Linter, type Linter as LinterTypes } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

/**
 * Synchronous calls block everything a process does: every call of a plugin host, every window of the
 * desktop app. The ESLint rule must fail there, whichever way such a call is written.
 */

const repo = fileURLToPath(new URL("../../../", import.meta.url));

function isConfig(value: unknown): value is LinterTypes.Config {
  return typeof value === "object" && value !== null;
}

/** The block of `eslint.config.mjs` that bans synchronous calls. */
async function synchronousBlock(): Promise<LinterTypes.Config> {
  const module: unknown = await import(pathToFileURL(join(repo, "eslint.config.mjs")).href);
  const config: unknown = isConfig(module) && "default" in module ? module.default : undefined;
  const block = (Array.isArray(config) ? config : [])
    .filter(isConfig)
    .find((entry) => JSON.stringify(entry.rules?.["no-restricted-imports"] ?? "").includes("Sync$"));
  if (block === undefined) throw new Error("eslint.config.mjs has no block that bans synchronous calls");
  return block;
}

const block = await synchronousBlock();
const parse: LinterTypes.Config = { files: ["**/*.ts"], languageOptions: { parser: tseslint.parser } };

function lint(file: string, code: string): string[] {
  return new Linter({ configType: "flat", cwd: repo })
    .verify(code, [parse, block], { filename: join(repo, file) })
    .map((message) => message.ruleId ?? "parse");
}

const BY_NAME = 'import { lstatSync } from "node:fs"; export const used = lstatSync;';
const ON_AN_OBJECT = "export const used = (fs) => fs.lstatSync('x');";

describe("synchronous calls", () => {
  it.each(["apps/plugin-host/src/link/probe.ts", "apps/desktop/src/main/core/probe.ts"])(
    "fail in %s",
    (file) => {
      expect(lint(file, BY_NAME)).toEqual(["no-restricted-imports"]);
      expect(lint(file, ON_AN_OBJECT)).toEqual(["no-restricted-syntax"]);
    },
  );

  it("are allowed where a process starts", () => {
    expect(lint("apps/plugin-host/src/main.ts", BY_NAME)).toEqual([]);
  });
});
