import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { ASYNC_FS, type FsCalls } from "./fs-calls.ts";
import { synchronousFsFor } from "./synchronous-fs.ts";

describe("SynchronousFs", () => {
  let temp: TempDir;
  let file: Buffer;
  let slow: string[];
  /** What the clock moves by each time it is read, twice for a call. */
  let step: number;
  let now: number;
  /** How often the event loop ran while the test waited. */
  let turns: number;
  let watching: NodeJS.Immediate;

  beforeEach(() => {
    temp = createTempDir("synchronous-fs");
    file = Buffer.from(join(temp.path, "a.txt"));
    writeFileSync(file, "hello");
    slow = [];
    step = 0;
    now = 0;
    turns = 0;
    const watch = () => {
      turns += 1;
      watching = setImmediate(watch);
    };
    watching = setImmediate(watch);
  });

  afterEach(() => {
    clearImmediate(watching);
    temp.remove();
  });

  const create = () =>
    synchronousFsFor(
      (rootId) => slow.push(rootId),
      () => {
        now += step;
        return now;
      },
    )("media");

  /** One whose disk answered each kind of call a moment ago. */
  async function awake() {
    const fs = create();
    const path = Buffer.from(join(temp.path, "awake"));
    // Opened on a thread, the first file is called there to its end.
    await (await fs.open(path, "wx")).close();
    const second = await fs.open(Buffer.from(join(temp.path, "second")), "wx");
    await second.write(Buffer.from("x"), 0, 1);
    await second.close();
    await fs.lstat(path);
    const open = await fs.open(path, "r");
    await open.read(Buffer.alloc(1), 0, 1, 0);
    await open.close();
    turns = 0;
    return fs;
  }

  it("answers small calls without a turn of the event loop", async () => {
    const fs = await awake();
    for (let index = 0; index < 500; index += 1) await fs.lstat(file);
    expect(turns).toBe(0);
  });

  it("lets the event loop run every 10 ms of calls", async () => {
    const fs = await awake();
    step = 0.4;
    for (let index = 0; index < 1000; index += 1) await fs.lstat(file);
    // Three looks at the clock for a call, so 1.2 ms: a turn after every nine calls or so.
    expect(turns).toBeGreaterThan(90);
    expect(slow).toEqual([]);
  });

  it("goes on asynchronously once a root is slow, also with a file already open", async () => {
    const fs = await awake();
    const into = Buffer.from(join(temp.path, "new.txt"));
    const open = await fs.open(into, "wx");
    step = 2;
    for (let index = 0; index < 16; index += 1) await fs.lstat(file);
    expect(slow).toEqual(["media"]);
    // No call is made on this thread any more, so none is measured.
    const before = now;
    turns = 0;
    await open.write(Buffer.from("later"), 0, 5);
    await open.utimes(1_000_000, 2_000_000);
    expect((await open.stat()).size).toBe(5n);
    await open.close();
    await fs.rename(into, file);
    expect(now).toBe(before);
    expect(turns).toBeGreaterThan(0);
    expect(readFileSync(file, "utf8")).toBe("later");
    expect(statSync(file).mtimeMs).toBe(2_000_000);
    expect(slow).toHaveLength(1);
  });

  it("moves the data of a large file asynchronously, chunk by chunk", async () => {
    const fs = await awake();
    const open = await fs.open(Buffer.from(join(temp.path, "large")), "wx");
    const chunk = Buffer.alloc(256 * 1024, 1);
    await open.write(chunk, 0, chunk.length);
    expect(turns).toBe(0);
    for (let index = 0; index < 4; index += 1) {
      const before = turns;
      await open.write(chunk, 0, chunk.length);
      expect(turns).toBeGreaterThan(before);
    }
    await open.close();
    expect(statSync(join(temp.path, "large")).size).toBe(5 * chunk.length);
  });

  describe("a disk that may be asleep", () => {
    /** Whether the call left the event loop to others, so it was made on a thread. */
    async function isOnThread(call: () => Promise<unknown>): Promise<boolean> {
      const before = turns;
      await call();
      return turns > before;
    }
    const lstat = (fs: FsCalls) => () => fs.lstat(file);
    const mkdir = (fs: FsCalls, name: string) => () => fs.mkdir(Buffer.from(join(temp.path, name)));

    it("gets the first call of each kind on a thread", async () => {
      const fs = create();
      expect(await isOnThread(lstat(fs))).toBe(true);
      expect(await isOnThread(lstat(fs))).toBe(false);
      expect(await isOnThread(mkdir(fs, "one"))).toBe(true);
      expect(await isOnThread(mkdir(fs, "two"))).toBe(false);
      const open = await fs.open(file, "r");
      const read = () => open.read(Buffer.alloc(5), 0, 5, 0);
      expect(await isOnThread(read)).toBe(true);
      expect(await isOnThread(read)).toBe(false);
      await open.close();
    });

    it("gets one there again after a pause, for each root by itself", async () => {
      const fsFor = synchronousFsFor(
        () => undefined,
        () => now,
      );
      const [media, backup] = [fsFor("media"), fsFor("backup")];
      const onThread = vi.spyOn(ASYNC_FS, "lstat");
      await media.lstat(file);
      now += 4_000;
      await media.lstat(file);
      now += 4_000;
      await media.lstat(file);
      expect(onThread).toHaveBeenCalledTimes(1);
      await backup.lstat(file);
      expect(onThread).toHaveBeenCalledTimes(2);
      now += 5_000;
      await media.lstat(file);
      await media.lstat(file);
      expect(onThread).toHaveBeenCalledTimes(3);
    });

    it("gets the first call of each kind in every folder on a thread", async () => {
      const fs = await awake();
      const folder = join(temp.path, "folder");
      mkdirSync(folder);
      writeFileSync(join(folder, "one"), "");
      const list = () => fs.readdir(Buffer.from(folder));
      expect(await isOnThread(list)).toBe(true);
      // The names may be in memory without what is known about the items.
      expect(await isOnThread(() => fs.lstat(Buffer.from(join(folder, "one"))))).toBe(true);
      expect(await isOnThread(() => fs.lstat(Buffer.from(join(folder, "two"))).catch(() => undefined))).toBe(
        false,
      );
      expect(await isOnThread(list)).toBe(false);
      expect(await isOnThread(() => fs.lstat(Buffer.from(join(folder, "one"))))).toBe(false);
    });

    it("gets the first change of a root on a thread, and nothing in a folder it made", async () => {
      const fs = create();
      const made = (name: string) => Buffer.from(join(temp.path, name));
      expect(await isOnThread(() => fs.mkdir(made("a")))).toBe(true);
      expect(await isOnThread(() => fs.mkdir(made("a/b")))).toBe(false);
      expect(await isOnThread(() => fs.lstat(made("a/b")))).toBe(false);
      expect(await isOnThread(() => fs.readdir(made("a/b")))).toBe(false);
      expect(await isOnThread(() => fs.rmdir(made("a/b")))).toBe(true);
    });

    it("lets no other call begin while one there is not answered yet", async () => {
      const fs = await awake();
      now += 5_000;
      const other = Buffer.from(join(temp.path, "second"));
      const asleep = Promise.withResolvers<void>();
      const onThread = vi.spyOn(ASYNC_FS, "lstat").mockImplementationOnce(async () => {
        await asleep.promise;
        throw new Error("Simulated");
      });
      try {
        const first = fs.lstat(file).catch(() => "answered");
        let ended = false;
        const second = fs.lstat(other).then(() => {
          ended = true;
        });
        await new Promise((resolve) => setImmediate(resolve));
        expect(ended).toBe(false);
        asleep.resolve();
        expect(await first).toBe("answered");
        await second;
        expect(onThread).toHaveBeenCalledTimes(1);
      } finally {
        onThread.mockRestore();
      }
    });
  });

  it("throws the errors of the asynchronous calls", async () => {
    const fs = await awake();
    await expect(fs.lstat(Buffer.from(join(temp.path, "missing")))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(fs.open(file, "wx")).rejects.toMatchObject({ code: "EEXIST" });
  });
});
