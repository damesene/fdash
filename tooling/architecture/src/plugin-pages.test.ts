import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { cssSelectors, pageViolations, usesPageViteConfig, versionViolations } from "./plugin-pages.ts";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const read = (file: string) => readFileSync(join(repo, file), "utf8");
const json = (file: string) => JSON.parse(read(file)) as Record<string, unknown>;

/** Every built-in plugin and the template, as repository-relative folders. */
const PLUGINS = [
  ...readdirSync(join(repo, "plugins"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => `plugins/${entry.name}`),
  "templates/plugin",
];
/** The folders with a page (`ui/index.html`) and the Vite configuration that builds it. */
const PAGES = PLUGINS.filter((dir) => existsSync(join(repo, dir, "ui/index.html"))).map((dir) => ({
  dir,
  config: existsSync(join(repo, dir, "vite.ui.config.ts"))
    ? `${dir}/vite.ui.config.ts`
    : `${dir}/vite.config.ts`,
}));
const BASE = cssSelectors(read("packages/plugin-sdk/page/fdash-page.css"));

describe("plugin pages share the SDK's page shell (m6 item 18, A1)", () => {
  it("finds the base selectors and the pages", () => {
    expect(BASE).toEqual(expect.arrayContaining([":root", "header", "button:focus-visible", "main:focus"]));
    expect(PAGES.map((page) => page.dir)).toEqual(
      expect.arrayContaining([
        "plugins/text-viewer",
        "plugins/pdf-viewer",
        "plugins/image-viewer",
        "templates/plugin",
      ]),
    );
  });

  it("links fdash-page.css after the theme script and never restyles its selectors", () => {
    const wrong = PAGES.flatMap(({ dir }) =>
      pageViolations(read(`${dir}/ui/index.html`), BASE).map((violation) => `${dir}: ${violation}`),
    );
    expect(wrong).toEqual([]);
  });

  it("builds every page with the SDK's pageViteConfig", () => {
    expect(
      PAGES.filter(({ config }) => !usesPageViteConfig(read(config))).map(({ config }) => config),
    ).toEqual([]);
  });

  it("fails on a page that restyles the base or leaves it out, and on a hand-written build", () => {
    const linked =
      '<script vite-ignore src="fdash-theme.js"></script>\n<link rel="stylesheet" vite-ignore href="fdash-page.css" />';
    expect(pageViolations(`${linked}<style>pre { margin: 0; }</style>`, BASE)).toEqual([]);
    expect(pageViolations(`${linked}<style>header { padding: 1rem; }</style>`, BASE)).toEqual([
      "restyles header of fdash-page.css",
    ]);
    expect(pageViolations(`${linked}<style>html,\n body { margin: 0; }</style>`, BASE)).toEqual([
      "restyles html of fdash-page.css",
      "restyles body of fdash-page.css",
    ]);
    expect(pageViolations('<script vite-ignore src="fdash-theme.js"></script>', BASE)).toEqual([
      "no link to fdash-page.css",
    ]);
    expect(
      usesPageViteConfig(
        'import { defineConfig } from "vite";\nexport default defineConfig({ root: "ui" });',
      ),
    ).toBe(false);
    expect(
      usesPageViteConfig(
        'import { pageViteConfig } from "@fdash-app/plugin-sdk/vite";\nexport default defineConfig(pageViteConfig());',
      ),
    ).toBe(true);
  });
});

describe("a plugin's version lives in its manifest only (m6 item 18, A2)", () => {
  it("holds for every built-in plugin and the template", () => {
    const wrong = PLUGINS.flatMap((dir) =>
      versionViolations(json(`${dir}/manifest.json`), json(`${dir}/package.json`)).map(
        (violation) => `${dir}: ${violation}`,
      ),
    );
    expect(wrong).toEqual([]);
  });

  it("fails on a second version in package.json or none in the manifest", () => {
    expect(versionViolations({ version: "1.0.0" }, { name: "p" })).toEqual([]);
    expect(versionViolations({ version: "1.0.0" }, { name: "p", version: "1.0.0" })).toEqual([
      "package.json has a version (manifest.json is the source)",
    ]);
    expect(versionViolations({}, { name: "p" })).toEqual(["manifest.json has no version"]);
  });
});
