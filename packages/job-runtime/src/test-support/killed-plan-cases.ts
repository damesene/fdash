import { testPath as p } from "@fdash-app/application/testing";
import type { ConflictPolicy, ConflictResolution, Operation } from "@fdash-app/domain";

const move = (from: string, to: string): Operation => ({ type: "move", from: p(from), to: p(to) });
const copy = (from: string, to: string): Operation => ({ type: "copy", from: p(from), to: p(to) });
const rename = (path: string, newName: string): Operation => ({
  type: "rename",
  path: p(path),
  newName: newName as never,
});
const remove = (path: string): Operation => ({ type: "delete", path: p(path) });
const mkdir = (path: string): Operation => ({ type: "mkdir", path: p(path) });
const write = (path: string, text: string): Operation => ({
  type: "writeFile",
  path: p(path),
  content: new TextEncoder().encode(text),
});

/** A plan of the kill matrix, on the files of `KILL_FILES`. */
export interface KillCase {
  readonly name: string;
  readonly operations: Operation[];
  readonly policy?: ConflictPolicy;
  readonly answer?: ConflictResolution;
  readonly caseSensitive?: boolean;
}

export const KILL_CASES: readonly KillCase[] = [
  {
    name: "a name taken over by the next file",
    operations: [rename("/media/one", "three"), rename("/media/two", "one")],
    policy: "overwrite",
  },
  {
    name: "two names swapped on one device",
    operations: [
      move("/media/one", "/media/other/t"),
      move("/media/two", "/media/one"),
      move("/media/other/t", "/media/two"),
    ],
    policy: "overwrite",
  },
  {
    name: "a name taken over across devices",
    operations: [
      move("/media/one", "/backup/one"),
      move("/media/two", "/media/one"),
      move("/backup/a.txt", "/media/two"),
    ],
    policy: "overwrite",
  },
  {
    name: "a folder name taken over by another folder",
    operations: [
      rename("/media/Docs", "Old"),
      mkdir("/media/Docs"),
      write("/media/Docs/new.txt", "new"),
      move("/media/other", "/media/Docs/other"),
    ],
  },
  {
    name: "a deleted name used again",
    operations: [remove("/media/one"), move("/media/two", "/media/one"), remove("/backup/full")],
  },
  {
    name: "a moved file deleted at its new place",
    operations: [move("/media/one", "/media/other/x"), remove("/media/other/x"), remove("/media/Docs")],
  },
  {
    name: "a moved file over one of the same size and time",
    operations: [move("/media/Docs/a.txt", "/backup/a.txt")],
    policy: "overwrite",
  },
  {
    name: "a folder moved across devices",
    operations: [move("/media/Docs", "/backup/Docs"), move("/media/one", "/backup/Docs/one")],
  },
  {
    name: "a folder merged into another across devices",
    operations: [move("/media/Docs", "/backup/full")],
    policy: "overwrite",
  },
  {
    name: "a folder merged with skipped files",
    operations: [move("/media/Docs", "/backup/full")],
    policy: "skip",
  },
  {
    name: "a folder merged with numbered names",
    operations: [copy("/media/Docs", "/backup/full"), move("/media/one", "/backup/a.txt")],
    policy: "rename",
  },
  {
    name: "answered questions",
    operations: [move("/media/Docs", "/backup/full"), copy("/media/two", "/backup/a.txt")],
    answer: "rename",
  },
  {
    name: "a folder renamed after a file moved into it across devices",
    operations: [move("/media/one", "/backup/full/one"), rename("/backup/full", "done")],
  },
  {
    name: "a folder renamed after a file moved out of it across devices",
    operations: [move("/media/Docs/a.txt", "/backup/new.txt"), rename("/media/Docs", "Papers")],
  },
  {
    name: "a folder renamed after a copy into it and a rename in it",
    operations: [
      copy("/backup/a.txt", "/media/other/x"),
      move("/media/one", "/media/other/one"),
      rename("/media/other", "all"),
      copy("/media/two", "/media/all/two"),
    ],
  },
  {
    name: "a folder renamed to another case of its name",
    operations: [move("/media/Docs", "/media/docs"), rename("/media/one", "ONE")],
    caseSensitive: false,
  },
];

interface SeededFile {
  readonly path: string;
  readonly content: string;
  readonly mtimeMs: number;
}

/**
 * Set as seconds in a floating point number, the times below lie some nanoseconds below their
 * millisecond on Linux; taken from floating point stats they are the next one.
 */
const BELOW_MS = 1_700_000_000_000;

/** What stands in the two roots before each plan. */
export const KILL_FILES: Readonly<
  Record<"media" | "backup", { readonly files: readonly SeededFile[]; readonly folders: readonly string[] }>
> = {
  media: {
    files: [
      { path: "/one", content: "FIRST", mtimeMs: BELOW_MS + 4 },
      { path: "/two", content: "SECOND", mtimeMs: -1_500 },
      { path: "/Docs/a.txt", content: "aaaa", mtimeMs: BELOW_MS + 8 },
      { path: "/Docs/b.txt", content: "bb", mtimeMs: BELOW_MS + 1 },
      { path: "/Docs/sub/c.txt", content: "c", mtimeMs: BELOW_MS + 7 },
    ],
    folders: ["/Docs/empty", "/other"],
  },
  backup: {
    files: [
      // The same size and time as what replaces it.
      { path: "/a.txt", content: "AAAA", mtimeMs: BELOW_MS + 8 },
      { path: "/full/a.txt", content: "AAAA", mtimeMs: BELOW_MS + 8 },
      { path: "/full/sub/c.txt", content: "older", mtimeMs: 1_000 },
    ],
    folders: [],
  },
};
