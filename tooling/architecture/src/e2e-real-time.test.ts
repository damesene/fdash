import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Linter, type Linter as LinterTypes } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

/**
 * The end-to-end suite never waits for real time to pass (owner decision 2026-12-22,
 * docs/testing.md "Time and motion"): page objects and specs move the page's clock or wait for a
 * state. The rule is the `noRealTime` part of the two e2e blocks of `eslint.config.mjs` (page
 * objects and fixtures, specs), run on probes.
 */

const repo = fileURLToPath(new URL("../../../", import.meta.url));

function isConfig(value: unknown): value is LinterTypes.Config {
  return typeof value === "object" && value !== null;
}

const module: unknown = await import(pathToFileURL(join(repo, "eslint.config.mjs")).href);
const config: unknown = isConfig(module) && "default" in module ? module.default : undefined;
const blocks = (Array.isArray(config) ? config : []).filter(isConfig);

/** The block of `eslint.config.mjs` whose `files` are exactly `glob`. */
function blockFor(glob: string): LinterTypes.Config {
  const block = blocks.find((entry) => Array.isArray(entry.files) && entry.files.join() === glob);
  if (block === undefined) throw new Error(`eslint.config.mjs has no block for ${glob}`);
  return { ...block, plugins: {} };
}

const parse: LinterTypes.Config = {
  files: ["**/*.ts"],
  languageOptions: { parser: tseslint.parser },
};

/** Only `no-restricted-syntax`: the block's other rules need the Playwright plugin and types. */
function syntaxOnly(block: LinterTypes.Config): LinterTypes.Config {
  const rule = block.rules?.["no-restricted-syntax"];
  if (rule === undefined) throw new Error("The block has no no-restricted-syntax rule");
  return { files: block.files ?? [], rules: { "no-restricted-syntax": rule } };
}

const pageObjects = syntaxOnly(blockFor("e2e/**/*.ts"));
const specs = syntaxOnly(blockFor("e2e/**/*.spec.ts"));

function lint(file: string, code: string): string[] {
  const linter = new Linter({ configType: "flat", cwd: repo });
  return linter
    .verify(code, [parse, pageObjects, specs], { filename: join(repo, file) })
    .map((message) => `${message.ruleId ?? "parse"}: ${message.message}`);
}

const MESSAGE =
  'no-restricted-syntax: e2e code never sleeps: move the page\'s clock (page.clock.runFor) or wait for a state (docs/testing.md "Time and motion").';

const SLEEPS: Record<string, string> = {
  waitForTimeout: "export async function f(page) { await page.waitForTimeout(500); }",
  "a timer": "export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));",
  "a timer in the page":
    "export async function f(page) { await page.evaluate(() => new Promise((r) => setTimeout(r, 0))); }",
  "an interval": "export function f(g) { return setInterval(g, 16); }",
  "a timer in a script string": 'export const S = "new Promise((done) => setTimeout(done, 150))";',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the probe is source code holding a template literal.
  "a timer in a template": "export const S = `new Promise((done) => setTimeout(done, ${150}))`;",
};

describe("e2e real time", () => {
  for (const [what, code] of Object.entries(SLEEPS)) {
    it(`fails on ${what} in a page object`, () => {
      expect(lint("e2e/pages/probe.ts", code)).toContain(MESSAGE);
    });
    it(`fails on ${what} in a spec`, () => {
      expect(lint("e2e/probe.spec.ts", code)).toContain(MESSAGE);
    });
  }

  it("allows moving the page's clock and waiting for a state", () => {
    const code = [
      "export async function f(page, list) {",
      "  await page.clock.runFor(500);",
      "  await expect.poll(() => list.count()).toBe(3);",
      "  clearTimeout(undefined);",
      "}",
    ].join("\n");
    expect(lint("e2e/pages/probe.ts", code)).toEqual([]);
  });
});
