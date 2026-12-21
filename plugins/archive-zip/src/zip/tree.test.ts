import { describe, expect, it } from "vitest";
import { readZipIndex } from "./central-directory.ts";
import { FLAG_UTF8 } from "./names.ts";
import { buildZip, extraField, type FixtureEntry, memoryReader } from "./test-support/zip-fixture.ts";
import { ZipTree } from "./tree.ts";

const t = (val: string) => ({ tag: "text", val }) as const;
const path = (text: string) => (text === "" ? [] : text.split("/").map(t));

async function treeOf(entries: readonly FixtureEntry[]): Promise<ZipTree> {
  const zip = buildZip(entries);
  return new ZipTree(await readZipIndex(memoryReader(zip).read, zip.length));
}

function names(tree: ZipTree, at: string): string[] | undefined {
  return tree.children(path(at))?.map((node) => `${node.name.val}${node.kind === "directory" ? "/" : ""}`);
}

function mtime(seconds: number): Uint8Array {
  const data = new Uint8Array(5);
  data[0] = 1;
  new DataView(data.buffer).setUint32(1, seconds, true);
  return extraField(0x5455, data);
}

describe("ZipTree", () => {
  it("builds folders from paths, implied or explicit, in archive order", async () => {
    const tree = await treeOf([
      { name: "z.txt" },
      { name: "src/b.ts" },
      { name: "src/a.ts" },
      { name: "empty/" },
      { name: "deep/er/still/file" },
    ]);
    expect(names(tree, "")).toEqual(["z.txt", "src/", "empty/", "deep/"]);
    expect(names(tree, "src")).toEqual(["b.ts", "a.ts"]);
    expect(names(tree, "empty")).toEqual([]);
    expect(names(tree, "deep/er")).toEqual(["still/"]);
    expect(names(tree, "z.txt")).toBeUndefined();
    expect(names(tree, "missing")).toBeUndefined();
    expect(tree.skipped).toBe(0);
  });

  it("finds nodes by exact segments", async () => {
    const tree = await treeOf([{ name: "Docs/Read Me.txt", flags: FLAG_UTF8 }]);
    expect(tree.node(path("Docs/Read Me.txt"))?.kind).toBe("file");
    expect(tree.node(path("Docs"))).toMatchObject({
      kind: "directory",
      entry: undefined,
      mtimeMs: undefined,
    });
    expect(tree.node(path("docs"))).toBeUndefined();
    expect(tree.node([{ tag: "bytes", val: "RG9jcw==" }])).toBeUndefined();
    expect(tree.node(path("Docs/Read Me.txt/x"))).toBeUndefined();
    expect(tree.node([])).toMatchObject({ kind: "directory" });
  });

  it("takes a directory's time from its own entry", async () => {
    const tree = await treeOf([
      { name: "dir/file", extra: mtime(2_000) },
      { name: "dir/", extra: mtime(1_000) },
    ]);
    const dir = tree.node(path("dir"));
    expect(dir).toMatchObject({ kind: "directory", mtimeMs: 1_000_000 });
    expect(names(tree, "")).toEqual(["dir/"]);
  });

  it("lets the last of duplicate files win", async () => {
    const tree = await treeOf([
      { name: "a", extra: mtime(1) },
      { name: "b" },
      { name: "a", extra: mtime(2) },
    ]);
    const node = tree.node(path("a"));
    expect(node?.kind === "file" ? node.entry.mtimeMs : undefined).toBe(2000);
    expect(names(tree, "")).toEqual(["a", "b"]);
  });

  it("skips unsafe entries and files shadowed by a directory", async () => {
    const tree = await treeOf([
      { name: "../evil" },
      { name: "/abs" },
      { name: "C:/win" },
      { name: "x" },
      { name: "x/inside" },
      { name: "x" },
      { name: "fine" },
    ]);
    expect(names(tree, "")).toEqual(["x/", "fine"]);
    expect(names(tree, "x")).toEqual(["inside"]);
    expect(tree.skipped).toBe(5);
  });
});
