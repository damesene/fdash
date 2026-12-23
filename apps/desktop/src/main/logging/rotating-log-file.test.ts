import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTempDir } from "../../test-support/temp-dir.ts";
import { RotatingLogFile } from "./rotating-log-file.ts";

const dirs: { remove(): void }[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) dir.remove();
});

function tempDir(): string {
  const dir = createTempDir("desktop-log");
  dirs.push(dir);
  return dir.path;
}

describe("RotatingLogFile", () => {
  it("creates the folder and appends lines in order", async () => {
    const dir = join(tempDir(), "logs", "nested");
    const file = new RotatingLogFile({ dir, name: "fdash", maxBytes: 1024, keep: 2 });
    file.write("one");
    file.write("two");
    await file.flush();
    expect(file.path).toBe(join(dir, "fdash.log"));
    expect(await readFile(file.path, "utf8")).toBe("one\ntwo\n");
  });

  it("appends to the file of an earlier run", async () => {
    const dir = tempDir();
    await writeFile(join(dir, "fdash.log"), "earlier\n");
    const file = new RotatingLogFile({ dir, name: "fdash", maxBytes: 1024, keep: 2 });
    file.write("now");
    await file.flush();
    expect(await readFile(file.path, "utf8")).toBe("earlier\nnow\n");
  });

  it("rotates by size and keeps only the newest older files", async () => {
    const dir = tempDir();
    const file = new RotatingLogFile({ dir, name: "fdash", maxBytes: 10, keep: 2 });
    for (const line of ["aaaaaaa", "bbbbbbb", "ccccccc", "ddddddd"]) file.write(line);
    await file.flush();
    expect((await readdir(dir)).sort()).toEqual(["fdash.1.log", "fdash.2.log", "fdash.log"]);
    expect(await readFile(join(dir, "fdash.log"), "utf8")).toBe("ddddddd\n");
    expect(await readFile(join(dir, "fdash.1.log"), "utf8")).toBe("ccccccc\n");
    expect(await readFile(join(dir, "fdash.2.log"), "utf8")).toBe("bbbbbbb\n");
  });

  it("keeps a line longer than the limit whole", async () => {
    const dir = tempDir();
    const file = new RotatingLogFile({ dir, name: "fdash", maxBytes: 4, keep: 1 });
    file.write("a long line");
    await file.flush();
    expect(await readFile(file.path, "utf8")).toBe("a long line\n");
  });

  it("drops lines it cannot write without throwing", async () => {
    const dir = tempDir();
    // A file where the folder should be: every write fails.
    await writeFile(join(dir, "blocked"), "");
    const file = new RotatingLogFile({ dir: join(dir, "blocked"), name: "fdash", maxBytes: 1024, keep: 1 });
    const stderr = process.stderr.write;
    const reported: string[] = [];
    process.stderr.write = (text: string | Uint8Array) => reported.push(String(text)) > 0;
    try {
      file.write("lost");
      file.write("lost too");
      await expect(file.flush()).resolves.toBeUndefined();
    } finally {
      process.stderr.write = stderr;
    }
    expect(reported).toHaveLength(1);
    expect(reported[0]).toContain("cannot write the log file");
  });
});
