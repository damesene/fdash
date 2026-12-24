import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../../test-support/temp-dir.ts";
import { type TestZipEntry, testZip } from "../../test-support/zip-writer.ts";
import { extractZip } from "./zip-extract.ts";

const LIMITS = { maxEntries: 10, maxTotalBytes: 1024 };
const temps: TempDir[] = [];

afterEach(() => {
  for (const temp of temps.splice(0)) temp.remove();
});

async function extract(entries: readonly TestZipEntry[], limits = LIMITS) {
  const temp = createTempDir("zip-extract");
  temps.push(temp);
  const archive = join(temp.path, "package.zip");
  await writeFile(archive, testZip(entries));
  const target = join(temp.path, "out");
  return { result: await extractZip(archive, target, limits), target };
}

describe("extractZip", () => {
  it("unpacks stored and deflated files and folders", async () => {
    const { result, target } = await extract([
      { name: "demo/" },
      { name: "demo/manifest.json", content: '{"id":"demo"}' },
      { name: "demo/ui/index.html", content: "<p>hello</p>".repeat(20), deflate: true },
    ]);
    expect(result.ok).toBe(true);
    expect(await readFile(join(target, "demo", "manifest.json"), "utf8")).toBe('{"id":"demo"}');
    expect(await readFile(join(target, "demo", "ui", "index.html"), "utf8")).toBe("<p>hello</p>".repeat(20));
  });

  it.each([
    ["an absolute path", "/etc/passwd"],
    ["a parent segment", "demo/../../escape.txt"],
    ["a backslash", "demo\\escape.txt"],
    ["a drive letter", "C:/escape.txt"],
  ])("refuses %s before writing anything", async (_what, name) => {
    const { result } = await extract([
      { name: "first.txt", content: "a" },
      { name, content: "x" },
    ]);
    expect(result.ok ? undefined : result.error.code).toBe("VALIDATION_ERROR");
  });

  // On every system: a plugin must be portable.
  it.each([
    "demo/a.",
    "demo/a ",
    "demo./a",
    "NUL",
    "demo/nul.txt",
    "demo/Com1/",
    "demo/a?.js",
    "x".repeat(256),
  ])("refuses the name %s, which Windows cannot store", async (name) => {
    const { result, target } = await extract([
      { name: "first.txt", content: "a" },
      { name, content: "x" },
    ]);
    expect(result.ok ? undefined : result.error.code).toBe("VALIDATION_ERROR");
    expect(result.ok ? undefined : result.error.message).toMatch(/cannot be stored on Windows/);
    expect(existsSync(target)).toBe(false);
  });

  it("takes names that only look like reserved ones", async () => {
    const { result } = await extract([{ name: ".a/null.txt" }, { name: "console" }]);
    expect(result.ok).toBe(true);
  });

  it("refuses links, duplicate names and archives over the limits", async () => {
    const link = await extract([{ name: "link", content: "/etc", mode: 0o120777 }]);
    expect(link.result.ok).toBe(false);
    const twice = await extract([
      { name: "a.txt", content: "1" },
      { name: "a.txt", content: "2" },
    ]);
    expect(twice.result.ok).toBe(false);
    const many = await extract([{ name: "a.txt" }, { name: "b.txt" }], { maxEntries: 1, maxTotalBytes: 10 });
    expect(many.result.ok ? undefined : many.result.error.message).toMatch(/more than 1 entries/);
    const big = await extract([{ name: "a.txt", content: "x".repeat(20) }], {
      maxEntries: 5,
      maxTotalBytes: 10,
    });
    expect(big.result.ok ? undefined : big.result.error.message).toMatch(/more than 10 bytes/);
  });

  // These failed as IO_ERROR in mkdir or writeFile instead of as an invalid package (M5-24).
  it.each([
    ["a file that is also a folder", ["a", "a/b"]],
    ["a file that is also a folder, listed later", ["a/b", "a"]],
    ["names that differ only in case", ["Read.me", "read.ME"]],
    ["a file and a folder that differ only in case", ["A", "a/b"]],
  ])("refuses %s as an invalid package", async (_what, names) => {
    const { result } = await extract(names.map((name) => ({ name, content: "x" })));
    expect(result.ok ? undefined : result.error.code).toBe("VALIDATION_ERROR");
  });

  it("refuses an entry that unpacks to more than it declares (a zip bomb)", async () => {
    const { result } = await extract([
      { name: "bomb.txt", content: "0".repeat(100_000), deflate: true, declaredSize: 100 },
    ]);
    expect(result.ok ? undefined : result.error.code).toBe("VALIDATION_ERROR");
  });

  it("refuses a file that is not a zip", async () => {
    const temp = createTempDir("zip-extract");
    temps.push(temp);
    await writeFile(join(temp.path, "plain.zip"), "not a zip at all, just text that is long enough");
    const result = await extractZip(join(temp.path, "plain.zip"), join(temp.path, "out"), LIMITS);
    expect(result.ok ? undefined : result.error.code).toBe("VALIDATION_ERROR");
  });
});
