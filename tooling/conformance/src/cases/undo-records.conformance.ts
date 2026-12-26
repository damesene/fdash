import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { at, submitOperations } from "../harness/operations.ts";
import { answer, jobIn, retry, stopped, succeeded } from "../harness/requests.ts";
import { type RecordedMark, undoRecordsOf } from "../harness/undo-records.ts";

/** What a job keeps so that it can be undone later (ADR-0055). */
describe("a finished job records", () => {
  const core = useTestedCore({ plugins: true });
  const file = (...names: string[]) => join(core().media, ...names);

  async function make(files: Readonly<Record<string, string>>) {
    for (const [name, content] of Object.entries(files)) {
      await mkdir(dirname(file(name)), { recursive: true });
      await writeFile(file(name), content);
    }
  }

  /** Expects that the mark is that of the item which is now at `name`. */
  async function expectMarkOf(name: string, mark: RecordedMark | undefined) {
    const now = await stat(file(name), { bigint: true });
    expect(mark).toMatchObject({ kind: "file", size: Number(now.size) });
    expect(mark?.mtimeMs).toBe(Number(now.mtimeNs / 1_000_000n));
    expect(mark?.identity).toMatch(new RegExp(`:${now.ino}$`));
  }

  it("the item of every move, and that a file was replaced", async () => {
    await make({ "one/a.txt": "a", "one/b.txt": "b", "two/b.txt": "older" });
    const moves = ["a.txt", "b.txt"].map(
      (name) => ({ type: "move", from: at("media", "one", name), to: at("media", "two", name) }) as const,
    );
    const { id } = await submitOperations(core(), moves, "overwrite");
    succeeded(await stopped(core(), id));
    const { steps, folders } = undoRecordsOf(core(), id);
    expect(steps.map(({ ref, ending, target }) => [ref, ending, target])).toEqual([
      ["0:", "renamed", "/media/two/a.txt"],
      ["1:", "renamed", "/media/two/b.txt"],
    ]);
    expect(steps.map(({ intent }) => intent?.replaced)).toEqual([undefined, true]);
    await expectMarkOf("two/a.txt", steps[0]?.intent?.source);
    await expectMarkOf("two/b.txt", steps[1]?.intent?.source);
    expect(folders).toEqual([]);
  });

  it("the files of a merged folder and the folders that went away", async () => {
    await make({ "in/a.txt": "a", "in/sub/b.txt": "b", "out/in/sub/old.txt": "old" });
    const move = { type: "move", from: at("media", "in"), to: at("media", "out", "in") } as const;
    const { id } = await submitOperations(core(), [move], "overwrite");
    succeeded(await stopped(core(), id));
    const { steps, folders } = undoRecordsOf(core(), id);
    expect(steps.map(({ ref, ending }) => [ref, ending])).toEqual([
      ["0:", "walked"],
      ["0:a.txt", "renamed"],
      ["0:sub/b.txt", "renamed"],
    ]);
    await expectMarkOf("out/in/sub/b.txt", steps[2]?.intent?.source);
    expect(folders).toEqual([{ path: "/media/in" }, { path: "/media/in/sub" }]);
  });

  it("a new folder and a written file as they are found afterwards", async () => {
    const { id } = await submitOperations(core(), [
      { type: "mkdir", path: at("media", "new") },
      { type: "writeFile", path: at("media", "new", "a.nfo"), text: "about" },
    ]);
    succeeded(await stopped(core(), id));
    const { steps, folders } = undoRecordsOf(core(), id);
    await expectMarkOf("new/a.nfo", steps.at(-1)?.made);
    expect(folders.map(({ path, made }) => [path, made?.kind])).toEqual([["/media/new", "directory"]]);
  });

  it("in a retry also what the failed run did", async () => {
    await make({ "first/a.txt": "a", "lost.txt": "new", "found/lost.txt": "old" });
    const { id } = await submitOperations(core(), [
      { type: "mkdir", path: at("media", "made") },
      { type: "move", from: at("media", "first", "a.txt"), to: at("media", "made", "a.txt") },
      { type: "copy", from: at("media", "lost.txt"), to: at("media", "found", "lost.txt") },
    ]);
    // What it copies goes away while it asks.
    const asking = await jobIn(core(), id, "waitingInput");
    await rename(file("lost.txt"), file("away.txt"));
    expect((await answer(core(), asking, "overwrite")).status).toBe(200);
    await jobIn(core(), id, "failed");
    await rename(file("away.txt"), file("lost.txt"));
    const again = await retry(core(), id);
    await answer(core(), await jobIn(core(), again.id, "waitingInput"), "overwrite");
    succeeded(await stopped(core(), again.id));
    expect(await readFile(file("found/lost.txt"), "utf8")).toBe("new");

    const { steps, folders } = undoRecordsOf(core(), again.id);
    expect(steps.map(({ ref, ending }) => [ref, ending])).toEqual([
      ["0:", null],
      ["1:", "renamed"],
      ["2:", "copied"],
    ]);
    await expectMarkOf("made/a.txt", steps[1]?.intent?.source);
    expect(folders).toEqual(undoRecordsOf(core(), id).folders);
    expect(folders.map(({ path }) => path)).toEqual(["/media/made"]);
  });
});
