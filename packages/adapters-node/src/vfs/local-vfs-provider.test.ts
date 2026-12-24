import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { ByteSourceError } from "@fdash-app/application";
import {
  displayName,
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
import { probeCaseSensitivity } from "./local-root-registry.ts";
import { LocalVfsProvider } from "./local-vfs-provider.ts";

const rootId = unwrap(parseRootId("media"));
const root = VfsPath.root(rootId);
const name = (text: string): EntryName => unwrap(parseEntryName(text));
const path = (...names: string[]): VfsPath => VfsPath.fromSegments(rootId, names.map(name));
const capabilities = {
  writable: false,
  caseSensitive: true,
  supportsSymlinks: true,
  supportsPosixPermissions: true,
};

function openHandles(): number {
  return process.getActiveResourcesInfo().filter((name) => name === "FileHandle").length;
}

async function collect(source: AsyncIterable<Uint8Array>): Promise<string> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of source) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

describe.each(FILE_CALLS)("LocalVfsProvider ($calls calls)", ({ fs }) => {
  let temp: TempDir;
  let dir: string;
  let outside: string;
  let provider: LocalVfsProvider;

  beforeEach(() => {
    temp = createTempDir("local-vfs");
    dir = join(temp.path, "root");
    outside = join(temp.path, "outside");
    mkdirSync(join(dir, "Movies"), { recursive: true });
    mkdirSync(outside);
    writeFileSync(join(dir, "Movies", "Alien (1979).mkv"), "0123456789");
    writeFileSync(join(dir, ".hidden"), "");
    writeFileSync(join(outside, "secret.txt"), "secret");
    utimesSync(join(dir, "Movies", "Alien (1979).mkv"), 1_000, 1_000);
    provider = new LocalVfsProvider({ root, osPath: dir, capabilities, platform: "linux", fs: fs() });
  });

  afterEach(() => temp.remove());

  it("lists a directory with kinds, sizes, times and hidden flags", async () => {
    const listing = unwrap(await provider.list(root));
    expect(listing.complete).toBe(true);
    const byName = new Map(listing.entries.map((entry) => [entry.name as string, entry]));
    expect(byName.get("Movies")).toMatchObject({ kind: "directory", isHidden: false });
    expect(byName.get(".hidden")).toMatchObject({ kind: "file", size: 0, isHidden: true });
    const movie = unwrap(await provider.stat(path("Movies", "Alien (1979).mkv")));
    expect(movie).toMatchObject({ kind: "file", size: 10, mtimeMs: 1_000_000 });
    expect(movie.path.equals(path("Movies", "Alien (1979).mkv"))).toBe(true);
    expect(movie.mode).toBeTypeOf("number");
  });

  it("reads a whole file and byte ranges", async () => {
    const file = path("Movies", "Alien (1979).mkv");
    expect(await collect(unwrap(await provider.read(file)))).toBe("0123456789");
    expect(await collect(unwrap(await provider.read(file, { start: 2, end: 5 })))).toBe("234");
    expect(await collect(unwrap(await provider.read(file, { start: 8 })))).toBe("89");
    expect((await provider.read(file, { start: 5, end: 2 })).ok).toBe(false);
    const directory = await provider.read(path("Movies"));
    expect(!directory.ok && directory.error.code).toBe("VALIDATION_ERROR");
  });

  // Windows can store no such name; that it is refused is tested with the platform names below.
  it.runIf(POSIX_NAMES)("keeps names that are not valid UTF-8, byte for byte", async () => {
    const raw = Buffer.from([0x66, 0xff, 0x3a, 0x2e, 0x74, 0x78, 0x74]); // f\xFF:.txt
    writeFileSync(Buffer.concat([Buffer.from(`${dir}/`), raw]), "bytes");
    const listed = unwrap(await provider.list(root)).entries.find(
      (entry) => displayName(entry.name) === "f\\xFF:.txt",
    );
    expect(listed).toBeDefined();
    const expected = unwrap(entryNameFromBytes(raw));
    expect(listed?.name).toBe(expected);
    expect(await collect(unwrap(await provider.read(VfsPath.fromSegments(rootId, [expected]))))).toBe(
      "bytes",
    );
  });

  it("refuses names the platform cannot store instead of treating them as separators", async () => {
    const slash = await provider.stat(path("Movies/Alien (1979).mkv"));
    expect(!slash.ok && slash.error.code).toBe("INVALID_NAME");
    const windows = new LocalVfsProvider({ root, osPath: dir, capabilities, platform: "win32" });
    const notUtf8 = await windows.stat(
      VfsPath.fromSegments(rootId, [unwrap(entryNameFromBytes(Uint8Array.of(0x66, 0xff)))]),
    );
    expect(!notUtf8.ok && notUtf8.error.code).toBe("INVALID_NAME");
    for (const bad of ["a:b", "CON", "x.", "a\\b"]) {
      const result = await windows.stat(path(bad));
      expect(!result.ok && result.error.code, bad).toBe("INVALID_NAME");
    }
  });

  it.runIf(SYMLINKS)("lists a symlink that leaves the root but never follows it", async () => {
    symlinkSync(outside, join(dir, "escape"));
    symlinkSync(join(outside, "secret.txt"), join(dir, "secret-link"));
    symlinkSync(join(dir, "Movies"), join(dir, "inside"));
    const entries = unwrap(await provider.list(root)).entries;
    const escaping = entries.find((entry) => entry.name === "escape");
    expect(escaping).toMatchObject({ kind: "symlink", symlink: {} });
    expect(escaping?.symlink?.target).toBeUndefined();
    const inside = entries.find((entry) => entry.name === "inside");
    expect(inside?.symlink?.target?.equals(path("Movies"))).toBe(true);
    for (const result of [
      await provider.list(path("escape")),
      await provider.read(path("secret-link")),
      await provider.read(path("escape", "secret.txt")),
      await provider.stat(path("escape", "secret.txt")),
    ]) {
      expect(!result.ok && result.error.code).toBe("OUTSIDE_ROOT");
    }
    expect(unwrap(await provider.list(path("inside"))).entries.map((entry) => entry.name)).toEqual([
      "Alien (1979).mkv",
    ]);
  });

  it.runIf(SYMLINKS)(
    "notices a directory swapped for a symlink out of the root after it was listed",
    async () => {
      expect(unwrap(await provider.list(path("Movies"))).entries).toHaveLength(1);
      rmSync(join(dir, "Movies"), { recursive: true });
      symlinkSync(outside, join(dir, "Movies"));
      const result = await provider.list(path("Movies"));
      expect(!result.ok && result.error.code).toBe("OUTSIDE_ROOT");
    },
  );

  it("refuses paths of another root and reports missing items", async () => {
    const other = VfsPath.root(unwrap(parseRootId("backup")));
    expect((await provider.list(other)).ok).toBe(false);
    const missing = await provider.stat(path("nope"));
    expect(!missing.ok && missing.error.code).toBe("NOT_FOUND");
    const notDir = await provider.list(path("Movies", "Alien (1979).mkv"));
    expect(!notDir.ok && notDir.error.code).toBe("NOT_A_DIRECTORY");
  });

  it("reports free space and refuses changes on a read-only root", async () => {
    expect(unwrap(await provider.freeSpace())).toBeGreaterThan(0);
    const result = await provider.mkdir(path("new"));
    expect(!result.ok && result.error.code).toBe("ROOT_READ_ONLY");
  });

  it("fails a read whose file shrank instead of delivering fewer bytes than announced", async () => {
    const file = path("Movies", "Alien (1979).mkv");
    const source = unwrap(await provider.read(file, { start: 0, end: 10 }));
    truncateSync(join(dir, "Movies", "Alien (1979).mkv"), 4);
    const failure = await collect(source).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ByteSourceError);
    expect((failure as ByteSourceError).error).toMatchObject({
      code: "IO_ERROR",
      details: { reason: "changed" },
    });
  });

  it.runIf(SYMLINKS)(
    "does not tell whether the target of a dangling link out of the root exists",
    async () => {
      symlinkSync(join(outside, "nothing-here"), join(dir, "dangling-out"));
      symlinkSync(join(dir, "Movies", "missing"), join(dir, "dangling-in"));
      for (const target of [path("dangling-out"), path("dangling-out", "x")]) {
        const result = await provider.read(target);
        expect(!result.ok && result.error.code).toBe("OUTSIDE_ROOT");
      }
      const inside = await provider.read(path("dangling-in"));
      expect(!inside.ok && inside.error.code).toBe("NOT_FOUND");
      // Chains: a dangling link through another link that leaves the root (second recheck).
      symlinkSync(join(outside, "missing"), join(dir, "abs-out"));
      symlinkSync(join(dir, "abs-out"), join(dir, "chain-missing"));
      symlinkSync(outside, join(dir, "dir-out"));
      symlinkSync("dir-out/missing", join(dir, "via-dir-out"));
      symlinkSync("Movies/../dangling-out", join(dir, "relative-chain"));
      for (const target of [
        path("chain-missing"),
        path("via-dir-out"),
        path("relative-chain"),
        path("dir-out", "missing"),
      ]) {
        const result = await provider.read(target);
        expect(!result.ok && result.error.code, target.toString()).toBe("OUTSIDE_ROOT");
      }
      symlinkSync("Movies/nothing", join(dir, "inner-chain"));
      symlinkSync("inner-chain", join(dir, "inner-chain-2"));
      const innerChain = await provider.read(path("inner-chain-2"));
      expect(!innerChain.ok && innerChain.error.code).toBe("NOT_FOUND");
    },
  );

  it("probes case sensitivity inside the root, never on the filesystem it is mounted on", async () => {
    const swappedExists = (() => {
      try {
        return statSync(join(dir, "mOVIES")).ino === statSync(join(dir, "Movies")).ino;
      } catch {
        return false;
      }
    })();
    expect(await probeCaseSensitivity(dir)).toBe(!swappedExists);
    expect(await probeCaseSensitivity(join(temp.path, "missing"))).toBeUndefined();
    const noLetters = join(temp.path, "digits");
    mkdirSync(join(noLetters, "123"), { recursive: true });
    expect(await probeCaseSensitivity(noLetters)).toBeUndefined();
  });

  it("opens nothing until a source is read, and refuses a file replaced in between", async () => {
    const file = path("Movies", "Alien (1979).mkv");
    const before = openHandles();
    const unread = unwrap(await provider.read(file));
    expect(openHandles()).toBe(before);
    void unread; // dropped unread: nothing to close
    const source = unwrap(await provider.read(file));
    writeFileSync(join(dir, "Movies", "new"), "other");
    renameSync(join(dir, "Movies", "new"), join(dir, "Movies", "Alien (1979).mkv"));
    await expect(collect(source)).rejects.toThrow(/replaced/);
  });

  it.runIf(SYMLINKS)("does not tell what exists behind a link out of the root", async () => {
    symlinkSync(outside, join(dir, "escape"));
    for (const name of ["secret.txt", "missing.txt"]) {
      const result = await provider.read(path("escape", name));
      expect(!result.ok && result.error.code, name).toBe("OUTSIDE_ROOT");
      const listed = await provider.list(path("escape", "missing-dir"));
      expect(!listed.ok && listed.error.code).toBe("OUTSIDE_ROOT");
    }
  });

  // POSIX only by design: Windows file systems have no FIFOs (docs/progress/windows-support.md, T1).
  it.skipIf(process.platform === "win32")("refuses a FIFO without blocking", async () => {
    execFileSync("mkfifo", [join(dir, "pipe")]);
    const result = await provider.read(path("pipe"));
    expect(!result.ok && result.error.code).toBe("VALIDATION_ERROR");
  });

  it("lists in a stable order", async () => {
    const names = async () => unwrap(await provider.list(root)).entries.map((entry) => entry.name);
    expect(await names()).toEqual(await names());
    expect(await names()).toEqual([...(await names())].sort());
  });
});
