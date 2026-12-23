import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join, posix, win32 } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SYMLINKS } from "../test-support/platform.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { FsPluginAssetReader, isStrictlyInside } from "./fs-plugin-asset-reader.ts";

let temp: TempDir;
let dir: string;

beforeEach(async () => {
  temp = createTempDir("plugin-assets");
  dir = temp.path;
  await mkdir(join(dir, "plugin", "ui"), { recursive: true });
  await writeFile(join(dir, "plugin", "ui", "index.html"), "<p>page</p>");
  await writeFile(join(dir, "secret.txt"), "secret");
  if (!SYMLINKS) return;
  await symlink(join("..", "..", "secret.txt"), join(dir, "plugin", "ui", "escape.txt"));
  await symlink("index.html", join(dir, "plugin", "ui", "alias.html"));
});

afterEach(() => temp.remove());

async function text(source: AsyncIterable<Uint8Array>): Promise<string> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of source) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

describe("FsPluginAssetReader", () => {
  it("reads a file of the plugin folder, also through a link inside it", async () => {
    const reader = new FsPluginAssetReader();
    for (const name of ["index.html", ...(SYMLINKS ? ["alias.html"] : [])]) {
      const asset = await reader.read(join(dir, "plugin"), ["ui", name]);
      if (!asset.ok) throw new Error(asset.error.message);
      expect(asset.value.size).toBe(11);
      expect(await text(asset.value.data)).toBe("<p>page</p>");
    }
  });

  it("refuses links out of the plugin folder, folders and missing files", async () => {
    const reader = new FsPluginAssetReader();
    for (const file of [["ui", "escape.txt"], ["ui"], ["ui", "none.js"], ["..", "secret.txt"]]) {
      expect(await reader.read(join(dir, "plugin"), file)).toMatchObject({
        ok: false,
        error: { code: "NOT_FOUND" },
      });
    }
  });
});

describe("isStrictlyInside", () => {
  it("takes only paths below the folder", () => {
    expect(isStrictlyInside("/p/x", "/p/x/a/b.js", posix)).toBe(true);
    expect(isStrictlyInside("/p/x", "/p/x", posix)).toBe(false);
    expect(isStrictlyInside("/p/x", "/p/y/a.js", posix)).toBe(false);
    expect(isStrictlyInside("/p/x", "/p", posix)).toBe(false);
    expect(isStrictlyInside("/p/x", "/p/x/..a/b.js", posix)).toBe(true);
  });

  // `relative` answers an absolute path for another drive (M5-26).
  it("refuses a file on another Windows drive", () => {
    expect(isStrictlyInside("C:\\plugins\\x", "C:\\plugins\\x\\page.html", win32)).toBe(true);
    expect(isStrictlyInside("C:\\plugins\\x", "D:\\secret.txt", win32)).toBe(false);
    expect(isStrictlyInside("C:\\plugins\\x", "C:\\plugins\\y\\a.js", win32)).toBe(false);
  });
});
