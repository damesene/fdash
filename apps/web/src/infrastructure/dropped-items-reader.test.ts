// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { readDropped } from "./dropped-items-reader.ts";

/** A file entry of a drop; `fails` makes reading it report an error (no permission). */
function fileEntry(name: string, fails = false): FileSystemFileEntry {
  return {
    name,
    isFile: true,
    isDirectory: false,
    file: (resolve: (file: File) => void, reject: (error: Error) => void) =>
      fails ? reject(new Error("denied")) : resolve(new File([name], name)),
  } as unknown as FileSystemFileEntry;
}

/**
 * A folder entry whose reader hands out `batches` one per call (then an empty one, the end);
 * `failAt` makes that call report an error instead.
 */
function folderEntry(
  name: string,
  batches: readonly (readonly FileSystemEntry[])[],
  failAt?: number,
): FileSystemDirectoryEntry & { readonly calls: () => number } {
  let calls = 0;
  return {
    name,
    isFile: false,
    isDirectory: true,
    calls: () => calls,
    createReader: () => ({
      readEntries: (resolve: (entries: FileSystemEntry[]) => void, reject: (error: Error) => void) => {
        const at = calls;
        calls += 1;
        if (at === failAt) reject(new Error("denied"));
        else resolve([...(batches[at] ?? [])]);
      },
    }),
  } as unknown as FileSystemDirectoryEntry & { readonly calls: () => number };
}

function transferOf(entries: readonly (FileSystemEntry | null)[], files: readonly File[] = []): DataTransfer {
  return {
    items: entries.map((entry) => ({ kind: "file", webkitGetAsEntry: () => entry })),
    files,
  } as unknown as DataTransfer;
}

const names = (items: Awaited<ReturnType<typeof readDropped>>) =>
  items.files.map(({ folders, file }) => [...folders, file.name].join("/"));

describe("readDropped", () => {
  it("reads a folder through every batch of its reader, and lists its folders, empty ones too", async () => {
    const empty = folderEntry("empty", []);
    const photos = folderEntry("photos", [
      [fileEntry("a.jpg"), fileEntry("b.jpg")],
      [fileEntry("c.jpg"), empty],
    ]);
    const items = await readDropped(transferOf([photos, fileEntry("top.txt")]));
    expect(photos.calls()).toBe(3);
    expect(names(items)).toEqual(["photos/a.jpg", "photos/b.jpg", "photos/c.jpg", "top.txt"]);
    expect(items.folders).toEqual([["photos"], ["photos", "empty"]]);
    expect(items.unreadable).toEqual([]);
  });

  it("skips and names what cannot be read, and never fails as a whole", async () => {
    // The second batch of `docs` cannot be read: what came before is kept, the folder is created.
    const docs = folderEntry("docs", [[fileEntry("a.txt")], [fileEntry("never.txt")]], 1);
    const broken = {
      name: "broken",
      isFile: false,
      isDirectory: true,
      createReader: () => {
        throw new Error("gone");
      },
    } as unknown as FileSystemEntry;
    const items = await readDropped(transferOf([docs, fileEntry("locked.txt", true), broken]));
    expect(names(items)).toEqual(["docs/a.txt"]);
    expect(items.folders).toEqual([["docs"]]);
    expect(items.unreadable).toEqual(["docs", "locked.txt", "broken"]);
  });

  it("takes the plain files when the browser gives no entries", async () => {
    const plain = new File(["x"], "plain.txt");
    const items = await readDropped(transferOf([null], [plain]));
    expect(items).toEqual({ files: [{ folders: [], file: plain }], folders: [], unreadable: [] });
  });
});
