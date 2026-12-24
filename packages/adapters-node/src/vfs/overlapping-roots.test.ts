import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { testPath as p } from "@fdash-app/application/testing";
import { unwrap } from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FILE_CALLS } from "../test-support/file-calls.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { LocalRootRegistry } from "./local-root-registry.ts";

/** Two roots where one shows a folder of the other, so every file below it has two paths. */
describe.each(FILE_CALLS)("LocalRootRegistry with overlapping roots ($calls calls)", ({ fs }) => {
  let temp: TempDir;
  let media: string;
  let roots: LocalRootRegistry;

  beforeEach(async () => {
    temp = createTempDir("overlapping-roots");
    media = join(temp.path, "media");
    mkdirSync(join(media, "sub"), { recursive: true });
    writeFileSync(join(media, "a.txt"), "content");
    roots = new LocalRootRegistry(
      [
        { id: "all", path: temp.path, writable: true },
        { id: "media", path: media, writable: true },
      ],
      process.platform,
      undefined,
      fs,
    );
  });

  afterEach(async () => {
    await roots.dispose();
    temp.remove();
  });

  const stat = async (path: string) => {
    const at = p(path);
    return unwrap(await unwrap(roots.provider(at.rootId)).stat(at));
  };
  const same = async (a: string, b: string) => unwrap(await roots.sameEntry(p(a), p(b)));
  const move = (from: string, to: string, overwrite: boolean) =>
    roots.renameAcrossRoots(p(from), p(to), { overwrite });

  it("gives one item one identity, whatever path leads to it", async () => {
    expect((await stat("/all/media/a.txt")).identity).toBeDefined();
    expect((await stat("/all/media/a.txt")).identity).toBe((await stat("/media/a.txt")).identity);
    expect((await stat("/all/media/sub")).identity).toBe((await stat("/media/sub")).identity);
    expect((await stat("/media/sub")).identity).not.toBe((await stat("/media/a.txt")).identity);
  });

  it("knows one entry under two paths, and two hard links as two entries", async () => {
    linkSync(join(media, "a.txt"), join(media, "b.txt"));
    linkSync(join(media, "a.txt"), join(media, "sub", "a.txt"));
    expect(await same("/all/media/a.txt", "/media/a.txt")).toBe(true);
    expect(await same("/all/media/sub", "/media/sub")).toBe(true);
    expect(await same("/all/media/a.txt", "/media/b.txt")).toBe(false);
    expect(await same("/all/media/a.txt", "/media/sub/a.txt")).toBe(false);
    const missing = await roots.sameEntry(p("/all/media/a.txt"), p("/media/none"));
    expect(!missing.ok && missing.error.code).toBe("NOT_FOUND");
  });

  it("keeps an entry renamed onto itself through another root, also one with hard links", async () => {
    unwrap(await move("/all/media/a.txt", "/media/a.txt", true));
    expect(readFileSync(join(media, "a.txt"), "utf8")).toBe("content");
    linkSync(join(media, "a.txt"), join(temp.path, "elsewhere.txt"));
    unwrap(await move("/all/media/a.txt", "/media/a.txt", true));
    expect(readdirSync(media).sort()).toEqual(["a.txt", "sub"]);
    expect(readFileSync(join(media, "a.txt"), "utf8")).toBe("content");
  });

  it("moves a hard link onto another one of its file, and only the target name stays", async () => {
    linkSync(join(media, "a.txt"), join(media, "sub", "a.txt"));
    const refused = await move("/all/media/a.txt", "/media/sub/a.txt", false);
    expect(!refused.ok && refused.error.code).toBe("ALREADY_EXISTS");
    unwrap(await move("/all/media/a.txt", "/media/sub/a.txt", true));
    expect(existsSync(join(media, "a.txt"))).toBe(false);
    expect(readFileSync(join(media, "sub", "a.txt"), "utf8")).toBe("content");
    expect(statSync(join(media, "sub", "a.txt")).nlink).toBe(1);
  });

  it("answers CYCLE for a folder renamed into itself through the other root", async () => {
    const result = await move("/all/media", "/media/sub/media", false);
    // Windows says that the folder is in use instead.
    expect(!result.ok && result.error.code).toMatch(/^(CYCLE|PERMISSION_DENIED|IO_ERROR)$/);
    expect(readFileSync(join(media, "a.txt"), "utf8")).toBe("content");
  });

  it("lists a folder and all folders above it, also above its root and through a link", async () => {
    // A junction needs no rights on Windows; elsewhere the type is ignored.
    symlinkSync(join(media, "sub"), join(temp.path, "link"), "junction");
    const all = unwrap(roots.provider(p("/all").rootId));
    const expected = [(await stat("/media/sub")).identity, (await stat("/all/media")).identity];
    expect(unwrap(await all.folderLineage(p("/all/link"))).slice(0, 2)).toEqual(expected);
    const lineage = unwrap(await unwrap(roots.provider(p("/media").rootId)).folderLineage(p("/media/sub")));
    expect(lineage.slice(0, 2)).toEqual(expected);
    expect(lineage).toContain((await stat("/all")).identity);
  });

  it("syncs files and folders to disk", async () => {
    const provider = unwrap(roots.provider(p("/media").rootId));
    unwrap(await provider.sync([p("/media/a.txt"), p("/media/sub")]));
    unwrap(await provider.sync([]));
    const missing = await provider.sync([p("/media/none/a.txt")]);
    expect(!missing.ok && missing.error.code).toBe("NOT_FOUND");
  });
});
