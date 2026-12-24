import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { type ByteSource, ByteSourceError } from "@fdash-app/application";
import {
  domainError,
  type EntryName,
  entryNameFromBytes,
  parseEntryName,
  parseRootId,
  unwrap,
  VfsPath,
} from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FILE_CALLS } from "../test-support/file-calls.ts";
import { POSIX_NAMES, SYMLINKS } from "../test-support/platform.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { LocalRootRegistry, probeWritableRoot } from "./local-root-registry.ts";
import { LocalVfsProvider } from "./local-vfs-provider.ts";

const rootId = unwrap(parseRootId("media"));
const name = (text: string): EntryName => unwrap(parseEntryName(text));
const path = (...names: string[]): VfsPath => VfsPath.fromSegments(rootId, names.map(name));
const capabilities = {
  writable: true,
  caseSensitive: true,
  supportsSymlinks: true,
  supportsPosixPermissions: true,
};
const bytesName = unwrap(entryNameFromBytes(new Uint8Array([0x6e, 0xff, 0x2e, 0x74])));

async function* chunks(...parts: string[]): ByteSource {
  for (const part of parts) yield new TextEncoder().encode(part);
}

const code = (result: { ok: boolean; error?: { code: string } }) => (result.ok ? "ok" : result.error?.code);

describe.each(FILE_CALLS)("LocalVfsProvider mutations ($calls calls)", ({ fs }) => {
  let temp: TempDir;
  let dir: string;
  let outside: string;
  let provider: LocalVfsProvider;

  beforeEach(() => {
    temp = createTempDir("local-mutations");
    dir = join(temp.path, "root");
    outside = join(temp.path, "outside");
    mkdirSync(join(dir, "docs"), { recursive: true });
    mkdirSync(outside);
    writeFileSync(join(dir, "docs", "a.txt"), "a");
    provider = new LocalVfsProvider({ root: VfsPath.root(rootId), osPath: dir, capabilities, fs: fs() });
  });

  afterEach(() => temp.remove());

  it("creates folders and refuses existing ones, missing parents and the root itself", async () => {
    unwrap(await provider.mkdir(path("docs", "new")));
    expect(statSync(join(dir, "docs", "new")).isDirectory()).toBe(true);
    expect(code(await provider.mkdir(path("docs", "new")))).toBe("ALREADY_EXISTS");
    expect(code(await provider.mkdir(path("missing", "x")))).toBe("NOT_FOUND");
    expect(code(await provider.mkdir(VfsPath.root(rootId)))).toBe("VALIDATION_ERROR");
  });

  it.skipIf(POSIX_NAMES)(
    "writes a file with its mtime, and refuses a name that is not UTF-8 (Windows)",
    async () => {
      const options = { overwrite: false, mtimeMs: 1_600_000_000_000 };
      unwrap(await provider.write(path("docs", "n.t"), chunks("hello ", "world"), options));
      expect(readFileSync(join(dir, "docs", "n.t"), "utf8")).toBe("hello world");
      expect(statSync(join(dir, "docs", "n.t")).mtimeMs).toBe(1_600_000_000_000);
      expect(code(await provider.write(path("docs").child(bytesName), chunks("x"), options))).toBe(
        "INVALID_NAME",
      );
      expect(readdirSync(join(dir, "docs")).sort()).toEqual(["a.txt", "n.t"]);
    },
  );

  it.runIf(POSIX_NAMES)(
    "writes a file with its mtime and mode, also under a name that is not UTF-8",
    async () => {
      unwrap(
        await provider.write(path("docs").child(bytesName), chunks("hello ", "world"), {
          overwrite: false,
          mtimeMs: 1_600_000_000_000,
          mode: 0o640,
        }),
      );
      const raw = Buffer.concat([
        Buffer.from(join(dir, "docs")),
        Buffer.from("/"),
        Buffer.from([0x6e, 0xff, 0x2e, 0x74]),
      ]);
      expect(readFileSync(raw, "utf8")).toBe("hello world");
      expect(statSync(raw).mtimeMs).toBe(1_600_000_000_000);
      expect(statSync(raw).mode & 0o777).toBe(0o640);
    },
  );

  it("replaces a file only with overwrite, never a folder, and leaves nothing behind on failure", async () => {
    expect(code(await provider.write(path("docs", "a.txt"), chunks("b"), { overwrite: false }))).toBe(
      "ALREADY_EXISTS",
    );
    unwrap(await provider.write(path("docs", "a.txt"), chunks("b"), { overwrite: true }));
    expect(readFileSync(join(dir, "docs", "a.txt"), "utf8")).toBe("b");
    expect(code(await provider.write(path("docs"), chunks("x"), { overwrite: true }))).toBe("ALREADY_EXISTS");
    async function* failing(): ByteSource {
      yield new TextEncoder().encode("partial");
      throw new ByteSourceError(domainError("IO_ERROR", "source vanished"));
    }
    expect(code(await provider.write(path("docs", "a.txt"), failing(), { overwrite: true }))).toBe(
      "IO_ERROR",
    );
    expect(code(await provider.write(path("docs", "new.txt"), failing(), { overwrite: false }))).toBe(
      "IO_ERROR",
    );
    expect(readFileSync(join(dir, "docs", "a.txt"), "utf8")).toBe("b");
    expect(readdirSync(join(dir, "docs")).sort()).toEqual(["a.txt"]);
  });

  it("stops a write when cancelled and removes the partial file", async () => {
    const signal = {
      aborted: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    async function* slow(): ByteSource {
      yield new TextEncoder().encode("one");
      signal.aborted = true;
      yield new TextEncoder().encode("two");
    }
    const result = await provider.write(path("docs", "c.txt"), slow(), { overwrite: false, signal });
    expect(code(result)).toBe("CANCELLED");
    expect(existsSync(join(dir, "docs", "c.txt"))).toBe(false);
  });

  it("refuses every change on a read-only root", async () => {
    const readOnly = new LocalVfsProvider({
      root: VfsPath.root(rootId),
      osPath: dir,
      capabilities: { ...capabilities, writable: false },
    });
    expect(code(await readOnly.mkdir(path("x")))).toBe("ROOT_READ_ONLY");
    expect(code(await readOnly.write(path("x"), chunks("x"), { overwrite: false }))).toBe("ROOT_READ_ONLY");
    expect(code(await readOnly.rename(path("docs"), path("d2"), { overwrite: false }))).toBe(
      "ROOT_READ_ONLY",
    );
    expect(code(await readOnly.remove(path("docs"), { recursive: true }))).toBe("ROOT_READ_ONLY");
  });

  it.runIf(SYMLINKS)("never writes through a symlink that leads out of the root", async () => {
    symlinkSync(outside, join(dir, "escape"));
    expect(code(await provider.write(path("escape", "x.txt"), chunks("x"), { overwrite: false }))).toBe(
      "OUTSIDE_ROOT",
    );
    expect(code(await provider.mkdir(path("escape", "sub")))).toBe("OUTSIDE_ROOT");
    // A final link is never followed: writing onto it with overwrite replaces the link itself.
    symlinkSync(join(outside, "target.txt"), join(dir, "docs", "link.txt"));
    unwrap(await provider.write(path("docs", "link.txt"), chunks("inside"), { overwrite: true }));
    expect(existsSync(join(outside, "target.txt"))).toBe(false);
    expect(lstatSync(join(dir, "docs", "link.txt")).isFile()).toBe(true);
    expect(readdirSync(outside)).toEqual([]);
  });

  it.runIf(SYMLINKS)("keeps confined changes away from symlinks inside the confinement", async () => {
    mkdirSync(join(dir, "out", "real"), { recursive: true });
    symlinkSync(join(dir, "docs"), join(dir, "out", "linked"));
    const confineTo = path("out");
    expect(code(await provider.mkdir(path("out", "real", "x"), { confineTo }))).toBe("ok");
    expect(code(await provider.mkdir(path("out", "linked", "x"), { confineTo }))).toBe("OUTSIDE_ROOT");
    expect(
      code(await provider.write(path("out", "linked"), chunks("x"), { overwrite: true, confineTo })),
    ).toBe("OUTSIDE_ROOT");
    expect(code(await provider.mkdir(path("docs", "x"), { confineTo }))).toBe("OUTSIDE_ROOT");
  });

  it("renames without clobbering, allows a case-only rename and refuses cycles and folders as targets", async () => {
    writeFileSync(join(dir, "docs", "b.txt"), "b");
    expect(
      code(await provider.rename(path("docs", "a.txt"), path("docs", "b.txt"), { overwrite: false })),
    ).toBe("ALREADY_EXISTS");
    unwrap(await provider.rename(path("docs", "a.txt"), path("docs", "b.txt"), { overwrite: true }));
    expect(readFileSync(join(dir, "docs", "b.txt"), "utf8")).toBe("a");
    unwrap(await provider.rename(path("docs", "b.txt"), path("docs", "B.txt"), { overwrite: false }));
    expect(readdirSync(join(dir, "docs"))).toEqual(["B.txt"]);
    mkdirSync(join(dir, "other"));
    expect(code(await provider.rename(path("docs", "B.txt"), path("other"), { overwrite: true }))).toBe(
      "ALREADY_EXISTS",
    );
    expect(code(await provider.rename(path("docs"), path("docs", "inner"), { overwrite: false }))).toBe(
      "CYCLE",
    );
    expect(code(await provider.rename(path("missing"), path("x"), { overwrite: false }))).toBe("NOT_FOUND");
  });

  it("renames onto a hard link of the same file only with overwrite, leaving no temporary name", async () => {
    linkSync(join(dir, "docs", "a.txt"), join(dir, "docs", "hard.txt"));
    expect(
      code(await provider.rename(path("docs", "a.txt"), path("docs", "hard.txt"), { overwrite: false })),
    ).toBe("ALREADY_EXISTS");
    expect(readdirSync(join(dir, "docs")).sort()).toEqual(["a.txt", "hard.txt"]);
    // On a case-sensitive volume, a hard link whose name differs only in case is a second entry,
    // not a case-only rename (this test directory may live on a case-insensitive volume).
    const caseSensitive = !existsSync(join(dir, "docs", "A.TXT"));
    if (caseSensitive) {
      linkSync(join(dir, "docs", "a.txt"), join(dir, "docs", "A.txt"));
      expect(
        code(await provider.rename(path("docs", "a.txt"), path("docs", "A.txt"), { overwrite: false })),
      ).toBe("ALREADY_EXISTS");
    }
    unwrap(await provider.rename(path("docs", "a.txt"), path("docs", "hard.txt"), { overwrite: true }));
    expect(readdirSync(join(dir, "docs")).sort()).toEqual(
      caseSensitive ? ["A.txt", "hard.txt"] : ["hard.txt"],
    );
    expect(readFileSync(join(dir, "docs", "hard.txt"), "utf8")).toBe("a");
  });

  it("treats a target reaching another hard link under another case as that link, not a case-only rename", async () => {
    // R-B2: `a.txt` renamed to `b.txt` next to its hard link `B.txt`. On a case-insensitive volume
    // `b.txt` reaches `B.txt`, a second entry of the same file; on a case-sensitive one it is free.
    linkSync(join(dir, "docs", "a.txt"), join(dir, "docs", "B.txt"));
    const caseInsensitive = existsSync(join(dir, "docs", "b.txt"));
    const listing = () => readdirSync(join(dir, "docs")).sort();
    if (caseInsensitive) {
      expect(
        code(await provider.rename(path("docs", "a.txt"), path("docs", "b.txt"), { overwrite: false })),
      ).toBe("ALREADY_EXISTS");
      expect(listing()).toEqual(["B.txt", "a.txt"]);
      unwrap(await provider.rename(path("docs", "a.txt"), path("docs", "b.txt"), { overwrite: true }));
      // The source name is gone and no temporary name is left; the file stays under the link's name.
      expect(listing()).toEqual(["B.txt"]);
      // A real case-only rename of a file that has another hard link still works.
      linkSync(join(dir, "docs", "B.txt"), join(dir, "docs", "other.txt"));
      unwrap(await provider.rename(path("docs", "B.txt"), path("docs", "b.txt"), { overwrite: true }));
      expect(listing()).toEqual(["b.txt", "other.txt"]);
    } else {
      unwrap(await provider.rename(path("docs", "a.txt"), path("docs", "b.txt"), { overwrite: false }));
      expect(listing()).toEqual(["B.txt", "b.txt"]);
    }
    expect(readFileSync(join(dir, "docs", "b.txt"), "utf8")).toBe("a");
  });

  it("removes files, links (not their targets) and trees, and refuses a non-empty folder without recursive", async () => {
    writeFileSync(join(outside, "keep.txt"), "keep");
    mkdirSync(join(dir, "tree", "deep"), { recursive: true });
    writeFileSync(
      Buffer.concat([
        Buffer.from(join(dir, "tree", "deep")),
        Buffer.from("/"),
        Buffer.from([POSIX_NAMES ? 0xff : 0x78]),
      ]),
      "x",
    );
    if (SYMLINKS) symlinkSync(outside, join(dir, "tree", "to-outside"));
    const notEmpty = await provider.remove(path("tree"), { recursive: false });
    expect(!notEmpty.ok && notEmpty.error.details).toMatchObject({ reason: "notEmpty" });
    unwrap(await provider.remove(path("tree"), { recursive: true }));
    expect(existsSync(join(dir, "tree"))).toBe(false);
    expect(readFileSync(join(outside, "keep.txt"), "utf8")).toBe("keep");
    unwrap(await provider.remove(path("docs", "a.txt"), { recursive: false }));
    expect(code(await provider.remove(path("docs", "a.txt"), { recursive: false }))).toBe("NOT_FOUND");
  });

  it("works below a path longer than the 260 characters Windows programs are limited to", async () => {
    const names = Array.from({ length: 8 }, (_, index) => `folder ${index} ${"x".repeat(40)}`);
    for (let depth = 1; depth <= names.length; depth++) {
      unwrap(await provider.mkdir(path(...names.slice(0, depth))));
    }
    expect(join(dir, ...names).length).toBeGreaterThan(260);
    unwrap(await provider.write(path(...names, "a.txt"), chunks("deep"), { overwrite: false }));
    unwrap(await provider.rename(path(...names, "a.txt"), path(...names, "b.txt"), { overwrite: false }));
    const listed = unwrap(await provider.list(path(...names)));
    expect(listed.entries.map((entry) => entry.name)).toEqual(["b.txt"]);
    let text = "";
    for await (const chunk of unwrap(await provider.read(path(...names, "b.txt")))) {
      text += new TextDecoder().decode(chunk);
    }
    expect(text).toBe("deep");
    unwrap(await provider.remove(path(names[0] ?? ""), { recursive: true }));
    expect(readdirSync(dir)).toEqual(["docs"]);
  });

  it.runIf(SYMLINKS)("creates relative symlinks to targets in the same root only", async () => {
    unwrap(await provider.symlink(path("docs", "link"), path("docs", "a.txt")));
    expect(readlinkSync(join(dir, "docs", "link"))).toBe("a.txt");
    unwrap(await provider.symlink(path("docs", "up"), path("other", "x")));
    expect(readlinkSync(join(dir, "docs", "up"))).toBe("../other/x");
    const elsewhere = VfsPath.root(unwrap(parseRootId("backup")));
    expect(code(await provider.symlink(path("docs", "bad"), elsewhere))).toBe("OUTSIDE_ROOT");
    const noLinks = new LocalVfsProvider({
      root: VfsPath.root(rootId),
      osPath: dir,
      capabilities: { ...capabilities, supportsSymlinks: false },
    });
    expect(code(await noLinks.symlink(path("docs", "l2"), path("docs", "a.txt")))).toBe("UNSUPPORTED");
  });
});

describe("LocalRootRegistry changes", () => {
  let temp: TempDir;

  beforeEach(() => {
    temp = createTempDir("local-registry");
  });

  afterEach(() => temp.remove());

  it("probes a writable root in a folder it removes again", async () => {
    const probed = await probeWritableRoot(temp.path);
    // On Windows it depends on the rights of the user.
    if (SYMLINKS) expect(probed.supportsSymlinks).toBe(true);
    expect(probed.supportsPosixPermissions).toBe(process.getuid?.() !== undefined);
    expect(typeof probed.caseSensitive).toBe("boolean");
    expect(readdirSync(temp.path)).toEqual([]);
  });

  it("moves between two roots on one device with one rename, without clobbering", async () => {
    mkdirSync(join(temp.path, "a"));
    mkdirSync(join(temp.path, "b"));
    writeFileSync(join(temp.path, "a", "f.txt"), "f");
    writeFileSync(join(temp.path, "b", "taken.txt"), "t");
    const registry = await LocalRootRegistry.open([
      { id: "a", path: join(temp.path, "a"), writable: true },
      { id: "b", path: join(temp.path, "b"), writable: true },
      { id: "c", path: join(temp.path, "b"), writable: false },
    ]);
    const at = (root: string, file: string) => VfsPath.fromSegments(unwrap(parseRootId(root)), [name(file)]);
    expect(
      code(await registry.renameAcrossRoots(at("a", "f.txt"), at("b", "taken.txt"), { overwrite: false })),
    ).toBe("ALREADY_EXISTS");
    unwrap(await registry.renameAcrossRoots(at("a", "f.txt"), at("b", "f.txt"), { overwrite: false }));
    expect(readFileSync(join(temp.path, "b", "f.txt"), "utf8")).toBe("f");
    expect(
      code(await registry.renameAcrossRoots(at("b", "f.txt"), at("c", "g.txt"), { overwrite: false })),
    ).toBe("ROOT_READ_ONLY");
  });
});
