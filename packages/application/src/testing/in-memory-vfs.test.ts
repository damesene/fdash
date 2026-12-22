import { type RootId, unwrap, VfsPath } from "@fdash-app/domain";
import { beforeEach, describe, expect, it } from "vitest";
import type { ByteSource } from "../ports/vfs-provider.ts";
import { FakeClock } from "./fake-clock.ts";
import { InMemoryRootRegistry } from "./in-memory-root-registry.ts";
import { InMemoryVfs } from "./in-memory-vfs.ts";
import { decodeUtf8, encodeUtf8 } from "./utf8.ts";

const media = "media" as RootId;
const p = (text: string): VfsPath => unwrap(VfsPath.parse(media, text));

async function text(source: ByteSource): Promise<string> {
  const parts: Uint8Array[] = [];
  for await (const chunk of source) parts.push(chunk);
  return decodeUtf8(Uint8Array.from(parts.flatMap((part) => [...part])));
}
async function* bytes(value: string): ByteSource {
  yield encodeUtf8(value);
}
const code = (result: { ok: boolean; error?: { code: string } }) => (result.ok ? "OK" : result.error?.code);

describe("InMemoryVfs", () => {
  let clock: FakeClock;
  let vfs: InMemoryVfs;

  beforeEach(() => {
    clock = new FakeClock(1000);
    vfs = new InMemoryVfs({ rootId: media, clock }).seedFile("/Movies/a.mkv", "abcdef").seedDir("/Empty");
  });

  it("lists children with kinds, sizes and hidden flags", async () => {
    vfs.seedFile("/.hidden", "x");
    const listing = unwrap(await vfs.list(p("/")));
    const summary = listing.entries.map((e) => [e.name, e.kind, e.size, e.isHidden]).sort();
    expect(summary).toEqual([
      [".hidden", "file", 1, true],
      ["Empty", "directory", undefined, false],
      ["Movies", "directory", undefined, false],
    ]);
    expect(listing.complete).toBe(true);
  });

  it("counts the direct children of directories, hidden ones included", async () => {
    vfs.seedFile("/Movies/.hidden", "x").seedDir("/Movies/Sub");
    const entries = unwrap(await vfs.list(p("/"))).entries;
    const count = (name: string) => entries.find((e) => e.name === name)?.childCount;
    expect(count("Movies")).toBe(3);
    expect(count("Empty")).toBe(0);
    expect(unwrap(await vfs.stat(p("/Movies/a.mkv"))).childCount).toBeUndefined();
  });

  it("reports NOT_FOUND, NOT_A_DIRECTORY and OUTSIDE_ROOT", async () => {
    expect(code(await vfs.list(p("/nope")))).toBe("NOT_FOUND");
    expect(code(await vfs.list(p("/Movies/a.mkv")))).toBe("NOT_A_DIRECTORY");
    expect(code(await vfs.stat(unwrap(VfsPath.parseText("/backup/x"))))).toBe("OUTSIDE_ROOT");
  });

  it("honours a cancelled signal", async () => {
    const ignore = (): void => undefined;
    const signal = { aborted: true, addEventListener: ignore, removeEventListener: ignore };
    expect(code(await vfs.list(p("/"), { signal }))).toBe("CANCELLED");
  });

  it("reads whole files and byte ranges", async () => {
    expect(await text(unwrap(await vfs.read(p("/Movies/a.mkv"))))).toBe("abcdef");
    expect(await text(unwrap(await vfs.read(p("/Movies/a.mkv"), { start: 2, end: 4 })))).toBe("cd");
    expect(await text(unwrap(await vfs.read(p("/Movies/a.mkv"), { start: 4 })))).toBe("ef");
  });

  it("creates directories once and needs an existing parent", async () => {
    expect(code(await vfs.mkdir(p("/New")))).toBe("OK");
    expect(code(await vfs.mkdir(p("/New")))).toBe("ALREADY_EXISTS");
    expect(code(await vfs.mkdir(p("/Missing/child")))).toBe("NOT_FOUND");
  });

  it("writes files, refusing to overwrite unless asked", async () => {
    expect(code(await vfs.write(p("/Movies/a.mkv"), bytes("new"), { overwrite: false }))).toBe(
      "ALREADY_EXISTS",
    );
    expect(vfs.readText("/Movies/a.mkv")).toBe("abcdef");
    expect(code(await vfs.write(p("/Movies/a.mkv"), bytes("new"), { overwrite: true }))).toBe("OK");
    expect(vfs.readText("/Movies/a.mkv")).toBe("new");
    expect(code(await vfs.write(p("/Empty"), bytes("x"), { overwrite: true }))).toBe("ALREADY_EXISTS");
  });

  it("renames, refuses cycles and keeps content", async () => {
    expect(code(await vfs.rename(p("/Movies"), p("/Movies/sub"), { overwrite: false }))).toBe("CYCLE");
    expect(code(await vfs.rename(p("/Movies/a.mkv"), p("/Empty/b.mkv"), { overwrite: false }))).toBe("OK");
    expect(vfs.exists("/Movies/a.mkv")).toBe(false);
    expect(vfs.readText("/Empty/b.mkv")).toBe("abcdef");
    vfs.seedFile("/Empty/c.mkv", "c");
    expect(code(await vfs.rename(p("/Empty/b.mkv"), p("/Empty/c.mkv"), { overwrite: false }))).toBe(
      "ALREADY_EXISTS",
    );
  });

  it("removes files and refuses non-empty directories unless recursive", async () => {
    expect(code(await vfs.remove(p("/Movies"), { recursive: false }))).toBe("IO_ERROR");
    expect(code(await vfs.remove(p("/Movies"), { recursive: true }))).toBe("OK");
    expect(vfs.exists("/Movies/a.mkv")).toBe(false);
    expect(code(await vfs.remove(p("/Movies"), { recursive: true }))).toBe("NOT_FOUND");
  });

  it("rejects every mutation on a read-only root", async () => {
    const ro = new InMemoryVfs({ rootId: media, clock, capabilities: { writable: false } }).seedFile(
      "/a",
      "x",
    );
    expect(code(await ro.mkdir(p("/b")))).toBe("ROOT_READ_ONLY");
    expect(code(await ro.write(p("/b"), bytes("x"), { overwrite: false }))).toBe("ROOT_READ_ONLY");
    expect(code(await ro.rename(p("/a"), p("/c"), { overwrite: false }))).toBe("ROOT_READ_ONLY");
    expect(code(await ro.remove(p("/a"), { recursive: false }))).toBe("ROOT_READ_ONLY");
    expect(ro.readText("/a")).toBe("x");
  });

  it("treats names case-insensitively on case-insensitive roots", async () => {
    const ci = new InMemoryVfs({ rootId: media, clock, capabilities: { caseSensitive: false } }).seedFile(
      "/Readme.md",
      "x",
    );
    expect(code(await ci.write(p("/README.MD"), bytes("y"), { overwrite: false }))).toBe("ALREADY_EXISTS");
    expect(code(await ci.stat(p("/readme.md")))).toBe("OK");
  });

  it("enforces capacity and reports free space", async () => {
    const small = new InMemoryVfs({ rootId: media, clock, capacityBytes: 10 }).seedFile("/a", "12345");
    expect(unwrap(await small.freeSpace())).toBe(5);
    expect(code(await small.write(p("/b"), bytes("123456"), { overwrite: false }))).toBe("NO_SPACE");
    expect(small.exists("/b")).toBe(false);
    expect(code(await small.write(p("/a"), bytes("1234567890"), { overwrite: true }))).toBe("OK");
  });

  it("stamps modification times from the clock", async () => {
    clock.set(5000);
    await vfs.write(p("/t.txt"), bytes("x"), { overwrite: false });
    expect(unwrap(await vfs.stat(p("/t.txt"))).mtimeMs).toBe(5000);
  });

  it("preserves mtime always and mode only where POSIX permissions are supported", async () => {
    await vfs.write(p("/copy.mkv"), bytes("x"), { overwrite: false, mtimeMs: 42, mode: 0o640 });
    const plain = unwrap(await vfs.stat(p("/copy.mkv")));
    expect(plain.mtimeMs).toBe(42);
    expect(plain.mode).toBeUndefined();
    const posix = new InMemoryVfs({ rootId: media, clock, capabilities: { supportsPosixPermissions: true } });
    await posix.write(p("/f"), bytes("x"), { overwrite: false, mode: 0o640 });
    expect(unwrap(await posix.stat(p("/f"))).mode).toBe(0o640);
  });

  it("creates symlinks only where supported and reports their target", async () => {
    expect(code(await vfs.symlink(p("/link"), p("/Movies")))).toBe("UNSUPPORTED");
    const links = new InMemoryVfs({ rootId: media, clock, capabilities: { supportsSymlinks: true } }).seedDir(
      "/Movies",
    );
    expect(code(await links.symlink(p("/link"), p("/Movies")))).toBe("OK");
    expect(code(await links.symlink(p("/link"), p("/Movies")))).toBe("ALREADY_EXISTS");
    const other = unwrap(VfsPath.parse("other" as RootId, "/x"));
    expect(code(await links.symlink(p("/link2"), other))).toBe("OUTSIDE_ROOT");
    const entry = unwrap(await links.stat(p("/link")));
    expect(entry.kind).toBe("symlink");
    expect(entry.symlink?.target?.equals(p("/Movies"))).toBe(true);
  });
});

describe("InMemoryRootRegistry", () => {
  const clock = new FakeClock(1);
  const q = (root: string, text: string) => unwrap(VfsPath.parse(root as RootId, text));

  it("moves between roots on the same device with one rename and refuses otherwise", async () => {
    const a = new InMemoryVfs({ rootId: "a" as RootId, clock, deviceId: "disk1" }).seedFile("/x.txt", "x");
    const b = new InMemoryVfs({ rootId: "b" as RootId, clock, deviceId: "disk1" }).seedDir("/in");
    const c = new InMemoryVfs({ rootId: "c" as RootId, clock, deviceId: "disk2" });
    const registry = new InMemoryRootRegistry([a, b, c]);
    expect(await registry.sameDevice(q("a", "/x.txt"), q("b", "/in"))).toBe(true);
    expect(await registry.sameDevice(q("a", "/x.txt"), q("c", "/"))).toBe(false);
    expect(
      code(await registry.renameAcrossRoots(q("a", "/x.txt"), q("c", "/x.txt"), { overwrite: false })),
    ).toBe("UNSUPPORTED");
    expect(
      code(await registry.renameAcrossRoots(q("a", "/x.txt"), q("b", "/in/x.txt"), { overwrite: false })),
    ).toBe("OK");
    expect(a.exists("/x.txt")).toBe(false);
    expect(b.readText("/in/x.txt")).toBe("x");
    await registry.dispose();
  });
});
