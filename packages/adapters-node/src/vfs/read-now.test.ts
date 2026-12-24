import { appendFileSync, statSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testPath as p } from "@fdash-app/application/testing";
import { unwrap, VfsPath } from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { ASYNC_FS, type FsCalls } from "./fs-calls.ts";
import { LocalVfsProvider } from "./local-vfs-provider.ts";

/** `read` with `now`: a small file is read through the handle it was checked with. */
describe("reading a small file at once", () => {
  let temp: TempDir;
  let file: string;
  let opened: number;
  /** Runs once, after a file was opened and looked at and before it is read. */
  let meanwhile: (() => void) | undefined;

  const fs: FsCalls = {
    ...ASYNC_FS,
    open: async (...args) => {
      opened += 1;
      const handle = await ASYNC_FS.open(...args);
      const read = handle.read.bind(handle);
      handle.read = (...part) => {
        meanwhile?.();
        meanwhile = undefined;
        return read(...part);
      };
      return handle;
    },
  };

  beforeEach(() => {
    temp = createTempDir("read-now");
    file = join(temp.path, "a.log");
    opened = 0;
    meanwhile = undefined;
  });

  afterEach(() => temp.remove());

  async function read() {
    const provider = new LocalVfsProvider({
      root: VfsPath.root(p("/media").rootId),
      osPath: temp.path,
      capabilities: {
        writable: false,
        caseSensitive: true,
        supportsSymlinks: true,
        supportsPosixPermissions: false,
      },
      fs,
    });
    const content = unwrap(await provider.read(p("/media/a.log"), undefined, { now: true }));
    const parts: Uint8Array[] = [];
    for await (const part of content) parts.push(part);
    return { opened: content.opened, text: Buffer.concat(parts).toString("utf8") };
  }

  it("opens the file once and tells its size and time", async () => {
    writeFileSync(file, "hello");
    utimesSync(file, 1_000, 1_234);
    expect(await read()).toEqual({ opened: { size: 5, mtimeMs: 1_234_000 }, text: "hello" });
    expect(opened).toBe(1);
  });

  it("reads an empty file", async () => {
    writeFileSync(file, "");
    expect((await read()).text).toBe("");
  });

  it("notices a file that grows while it is read, and reads all of it", async () => {
    writeFileSync(file, "hello");
    meanwhile = () => appendFileSync(file, " and more");
    expect(await read()).toMatchObject({ opened: { size: 14 }, text: "hello and more" });
  });

  it("notices a file that shrinks while it is read", async () => {
    writeFileSync(file, "hello");
    meanwhile = () => truncateSync(file, 2);
    expect(await read()).toMatchObject({ opened: { size: 2 }, text: "he" });
  });

  it("streams a file of a chunk or more, opened again when the reading starts", async () => {
    writeFileSync(file, Buffer.alloc(256 * 1024, "x"));
    const { opened: details, text } = await read();
    expect(details?.size).toBe(statSync(file).size);
    expect(text).toHaveLength(256 * 1024);
    expect(opened).toBe(2);
  });
});
