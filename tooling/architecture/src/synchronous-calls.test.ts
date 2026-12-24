import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Linter, type Linter as LinterTypes } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";
import { readSources } from "./read-sources.ts";

/**
 * Synchronous calls block every request and job of a process. One file makes them, for the job worker
 * (ADR-0039): the ESLint rule must still fail everywhere else, and nothing but the worker's entry
 * point may use that file, so the server, the desktop app's core and plugin hosts never do.
 */

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const SYNCHRONOUS_FS = "packages/adapters-node/src/vfs/synchronous-fs.ts";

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

/** How each line that exports something from `file` begins. */
function exportsOf(file: string): string[] {
  return readFileSync(join(repo, file), "utf8").match(/^export\b[^(={]*[(={]/gm) ?? [];
}

const BY_NAME = 'import { lstatSync } from "node:fs"; export const used = lstatSync;';
const ON_AN_OBJECT = "export const used = (fs) => fs.lstatSync('x');";

describe("synchronous calls", () => {
  it.each([
    "packages/adapters-node/src/vfs/local-mutations.ts",
    "packages/adapters-node/src/vfs/fs-calls.ts",
    "packages/adapters-node/src/vfs/slow-calls.ts",
    "packages/adapters-node/src/process/probe.ts",
    "packages/job-runtime/src/executor/probe.ts",
    "packages/core-api/src/probe.ts",
    "apps/worker/src/probe.ts",
    "apps/server/src/probe.ts",
    "apps/plugin-host/src/probe.ts",
    "apps/desktop/src/core/probe.ts",
    // A file of the same name elsewhere is not the one that may.
    "packages/job-runtime/src/synchronous-fs.ts",
  ])("fail in %s", (file) => {
    expect(lint(file, BY_NAME)).toEqual(["no-restricted-imports"]);
    expect(lint(file, ON_AN_OBJECT)).toEqual(["no-restricted-syntax"]);
  });

  it("are allowed in the one file that makes them", () => {
    expect(lint(SYNCHRONOUS_FS, BY_NAME)).toEqual([]);
  });

  it("are used by the job worker's entry point only", async () => {
    const files = globSync(["apps/*/src/**/*.{ts,tsx}", "packages/*/src/**/*.{ts,tsx}"], { cwd: repo })
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => !file.endsWith(".test.ts") && !file.includes("/test-support/"));
    const users = (await readSources(files))
      .filter(({ source }) => /synchronousFsFor|SynchronousFs\b|synchronous-fs\.ts/.test(source))
      .map(({ file }) => file)
      .sort();
    expect(users).toEqual(["apps/worker/src/main.ts", "packages/adapters-node/src/index.ts", SYNCHRONOUS_FS]);
  });

  // The search above goes by this name, so there must be no other one for what the file offers.
  it("leave their file under one name only", () => {
    expect(exportsOf(SYNCHRONOUS_FS)).toEqual(["export function synchronousFsFor("]);
    const index = readFileSync(join(repo, "packages/adapters-node/src/index.ts"), "utf8");
    expect(index.match(/[^;]*synchronous-fs\.ts[^;]*;/g)?.map((line) => line.trim())).toEqual([
      'export { synchronousFsFor } from "./vfs/synchronous-fs.ts";',
    ]);
  });
});
