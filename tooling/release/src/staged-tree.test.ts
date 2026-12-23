import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { REQUIRED_TEXTS, stagedTreeProblems, WEB_BUILD_ID_FILE, webBuildId } from "./staged-tree.ts";

/** A complete staged tree whose web bundle was built as `build`. */
function completeTree(build: string): Map<string, string> {
  const files = new Map<string, string>();
  // One file may have to contain several texts.
  for (const { path, contains } of REQUIRED_TEXTS) {
    files.set(path, `${files.get(path) ?? ""}text with ${contains} in it\n`);
  }
  files.set(WEB_BUILD_ID_FILE, JSON.stringify({ build }));
  return files;
}

const reader = (files: ReadonlyMap<string, string>) => async (path: string) => files.get(path);

describe("staged runtime tree", () => {
  it("passes a tree with every licence text and a web bundle built as the core's version", async () => {
    expect(await stagedTreeProblems(reader(completeTree("0.9.0")), "0.9.0")).toEqual([]);
  });

  it("refuses a web bundle built as another version than the core (a reload offer on every start)", async () => {
    const problems = await stagedTreeProblems(reader(completeTree("dev")), "0.9.0");
    expect(problems).toEqual([expect.stringContaining('built as "dev" but the core reports "0.9.0"')]);
  });

  it("refuses a tree without the build id file", async () => {
    const files = completeTree("0.9.0");
    files.delete(WEB_BUILD_ID_FILE);
    expect(await stagedTreeProblems(reader(files), "0.9.0")).toEqual([
      `${WEB_BUILD_ID_FILE} is missing or has no build id`,
    ]);
  });

  it("names every missing or wrong licence text", async () => {
    const files = completeTree("dev");
    files.delete("LICENSE");
    files.delete("plugins/renditions/dist/licenses/wasm-vips/LGPL-3.0.txt");
    files.set("apps/web/dist/THIRD-PARTY-LICENSES.md", "# Licenses\n");
    expect(await stagedTreeProblems(reader(files), "dev")).toEqual([
      "LICENSE is missing",
      'apps/web/dist/THIRD-PARTY-LICENSES.md does not contain "## react - "',
      "plugins/renditions/dist/licenses/wasm-vips/LGPL-3.0.txt is missing",
    ]);
  });

  it("requires the AGPL text, the LGPL and GPL texts of wasm-vips' parts and the web bundle's notices", () => {
    const paths = REQUIRED_TEXTS.map(({ path }) => path);
    expect(paths).toEqual(
      expect.arrayContaining([
        "LICENSE",
        "apps/web/dist/THIRD-PARTY-LICENSES.md",
        "plugins/renditions/dist/licenses/wasm-vips/LGPL-3.0.txt",
        "plugins/renditions/dist/licenses/wasm-vips/GPL-3.0.txt",
        "plugins/renditions/dist/licenses/wasm-feature-detect/LICENSE",
        "plugins/renditions/dist/licenses/thumbhash/LICENSE",
      ]),
    );
  });

  it("reads the build id and ignores anything else", () => {
    expect(webBuildId('{"build":"0.9.0"}')).toBe("0.9.0");
    for (const text of [undefined, "", "{", '{"build":""}', '{"build":1}', "null"]) {
      expect(webBuildId(text)).toBeUndefined();
    }
  });
});

describe("the LGPL source offer of the renditions plugin", () => {
  it("links the upstream release of the wasm-vips version the plugin ships", async () => {
    const root = new URL("../../../", import.meta.url);
    const manifest = JSON.parse(await readFile(new URL("plugins/renditions/package.json", root), "utf8")) as {
      dependencies: Record<string, string>;
    };
    const link = `https://github.com/kleisauke/wasm-vips/releases/tag/v${manifest.dependencies["wasm-vips"]}`;
    const notice = REQUIRED_TEXTS.find(({ path }) => path === "plugins/renditions/THIRD-PARTY-NOTICES.md");
    expect(notice?.contains).toBe(link);
    for (const file of ["plugins/renditions/THIRD-PARTY-NOTICES.md", "THIRD-PARTY-NOTICES.md"]) {
      expect(await readFile(new URL(file, root), "utf8")).toContain(link);
    }
  });
});
