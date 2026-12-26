import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { at, type EditOperation, editIntoPadding, editOf, submitOperations } from "../harness/operations.ts";
import { jobIn, resume, retry, stopped, succeeded } from "../harness/requests.ts";
import { until } from "../harness/until.ts";
import type { StopPoint } from "../harness/worker-disk.ts";

const run = promisify(execFile);

const SONGS = ["1.song", "2.song"] as const;
/** Large enough that it is copied in several pieces. */
const MUSIC = "music ".repeat(400_000);
const OLD = `old ${MUSIC}`;
const NEW = `new title ${MUSIC}`;
const PADDED = `TAG:a${"\0".repeat(10)}${MUSIC}`;
const GROWN = `TAG:newa${"\0".repeat(7)}${MUSIC}`;
/** More file calls than a job makes for both songs. */
const MANY_CALLS = 400;

/**
 * Gives the file a time in the last 100 ns of a millisecond, which a number of milliseconds rounds up to the next.
 * The system does it, because `utimes` of Node sets whole milliseconds on Windows.
 */
async function changedAtTheEndOfAMillisecond(file: string) {
  const time = "2026-12-26T05:42:09.1729999Z";
  const script = "[IO.File]::SetLastWriteTimeUtc($env:FILE, [DateTime]::Parse($env:TIME).ToUniversalTime())";
  await (process.platform === "win32"
    ? run("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], {
        env: { ...process.env, FILE: file, TIME: time },
      })
    : run("touch", ["-d", time, file]));
  expect((await stat(file, { bigint: true })).mtimeNs % 1_000_000n).toBe(999_900n);
}

/** The file at the path is the old one or the new one, whole, wherever the job is cut off (ADR-0049). */
describe("the edit of a file", { timeout: 120_000 }, () => {
  const core = useTestedCore({ plugins: true, workerDisk: true });
  let count = 0;

  /** `padded`: the edits grow a tag into its padding, so that the new files look like the old ones. */
  async function songs({ padded = false } = {}) {
    count += 1;
    const name = `songs${count}`;
    const folder = join(core().media, name);
    await mkdir(folder);
    const edits: EditOperation[] = [];
    for (const song of SONGS) {
      const [file, path] = [join(folder, song), at("media", name, song)];
      await writeFile(file, padded ? PADDED : OLD);
      edits.push(
        padded
          ? await editIntoPadding(file, path, "new", { offset: 4, padding: 12 })
          : await editOf(file, path, 3, "new title"),
      );
    }
    return { folder, edits };
  }

  /** What each song is; anything but the two whole files is told apart. */
  const stateOf = async (folder: string) => {
    const contents = await Promise.all(SONGS.map((song) => readFile(join(folder, song), "utf8")));
    const stateOfText = (text: string) =>
      text === OLD || text === PADDED
        ? "old"
        : text === NEW || text === GROWN
          ? "new"
          : `broken (${text.length})`;
    return contents.map(stateOfText);
  };

  /** Runs the edits to `point` and kills the worker or the server; answers the job, or none if it ended before. */
  async function killAt(edits: readonly EditOperation[], point: StopPoint, victim: "server" | "worker") {
    await core().disk.holdAt(point);
    const { id } = await submitOperations(core(), edits);
    const held = core()
      .disk.untilHeld()
      .then(() => "held");
    const ended = stopped(core(), id).then(() => "ended");
    // The one that loses waits until its time is up, and nobody asks it any more.
    for (const waiting of [held, ended]) waiting.catch(() => undefined);
    if ((await Promise.race([held, ended])) === "ended") return undefined;
    if (victim === "server") await core().kill();
    await core().disk.killHeld();
    if (victim === "server") await core().startAgain();
    await jobIn(core(), id, victim === "server" ? "interrupted" : "failed");
    return id;
  }

  async function goOn(id: string, victim: "server" | "worker") {
    const next = victim === "server" ? await resume(core(), id) : await retry(core(), id);
    const job = await stopped(core(), next.id);
    succeeded(job);
    return job;
  }

  /** Both songs are new, and nothing of the killed worker is left. */
  async function expectDone(folder: string) {
    expect(await stateOf(folder)).toEqual(["new", "new"]);
    const names = await until(
      () => readdir(folder),
      (found) => found.length === SONGS.length,
    );
    expect(names.sort()).toEqual([...SONGS]);
  }

  it.each(["worker", "server"] as const)(
    "leaves whole files wherever its %s is killed, and goes on to the end",
    async (victim) => {
      // The server takes longer to start again, so it is killed at fewer places.
      const step = victim === "worker" ? 1 : 5;
      let kills = 0;
      for (let call = 1; call < MANY_CALLS; call += step) {
        const { folder, edits } = await songs();
        const id = await killAt(edits, { stopAtCall: String(call) }, victim);
        if (id === undefined) break;
        kills += 1;
        const state = await stateOf(folder);
        expect(["old old", "new old", "new new"], `killed at call ${call}`).toContain(state.join(" "));
        const job = await goOn(id, victim);
        expect(job.result?.warnings ?? [], `killed at call ${call}: ${state.join(" ")}`).toEqual([]);
        await expectDone(folder);
      }
      expect(kills).toBeGreaterThan(victim === "worker" ? 20 : 4);
      expect(kills).toBeLessThan(MANY_CALLS / step - 1);
    },
  );

  it.each([
    { moment: "stopAt", victim: "worker", padded: false },
    { moment: "stopAfter", victim: "worker", padded: false },
    { moment: "stopAt", victim: "worker", padded: true },
    { moment: "stopAfter", victim: "worker", padded: true },
    { moment: "stopAt", victim: "server", padded: true },
    { moment: "stopAfter", victim: "server", padded: true },
  ] as const)(
    "knows after a kill of the $victim at the rename ($moment, padded: $padded) what it did",
    async ({ moment, victim, padded }) => {
      const { folder, edits } = await songs({ padded });
      const id = await killAt(edits, { [moment]: SONGS[0] } as unknown as StopPoint, victim);
      expect(await stateOf(folder)).toEqual([moment === "stopAt" ? "old" : "new", "old"]);
      expect((await goOn(id ?? "", victim)).result?.warnings ?? []).toEqual([]);
      await expectDone(folder);
    },
  );

  it("goes on with a file that the killed worker did not come to, whatever its time", async () => {
    const { folder, edits } = await songs();
    const untouched = join(folder, SONGS[1]);
    await changedAtTheEndOfAMillisecond(untouched);
    const again = await editOf(untouched, at("media", `songs${count}`, SONGS[1]), 3, "new title");
    const id = await killAt([...edits.slice(0, 1), again], { stopAt: SONGS[0] }, "worker");
    expect(await stateOf(folder)).toEqual(["old", "old"]);
    expect((await goOn(id ?? "", "worker")).result?.warnings ?? []).toEqual([]);
    await expectDone(folder);
  });

  it("leaves what somebody made of the file after the kill", async () => {
    const { folder, edits } = await songs();
    const id = await killAt(edits, { stopAt: SONGS[0] }, "worker");
    await writeFile(join(folder, SONGS[0]), "somebody else's");
    const job = await goOn(id ?? "", "worker");
    expect(job.result?.warnings).toHaveLength(1);
    expect(await readFile(join(folder, SONGS[0]), "utf8")).toBe("somebody else's");
    expect(await readFile(join(folder, SONGS[1]), "utf8")).toBe(NEW);
  });

  it("is not made by a second job while the first one is at it", async () => {
    const { folder, edits } = await songs();
    await core().disk.holdAt({ stopAt: SONGS[0] });
    const first = await submitOperations(core(), edits);
    await core().disk.untilHeld();
    const second = await stopped(core(), (await submitOperations(core(), edits)).id);
    succeeded(second);
    expect(second.result?.warnings?.[0]).toMatch(/another program uses it/);
    expect(await stateOf(folder)).toEqual(["old", "new"]);
    await core().disk.killHeld();
    await jobIn(core(), first.id, "failed");
    await goOn(first.id, "worker");
    await expectDone(folder);
  });

  it("leaves the files when the disk does not hold what was written", async () => {
    const { folder, edits } = await songs();
    await core().disk.setFaults({ disk: "altering", dir: folder });
    const job = await stopped(core(), (await submitOperations(core(), edits)).id);
    expect(job.status).toBe("failed");
    expect(job.error?.details).toMatchObject({ reason: "verifyFailed" });
    expect(await stateOf(folder)).toEqual(["old", "old"]);
    await core().disk.setFaults();
    expect((await readdir(folder)).sort()).toEqual([...SONGS]);
  });

  it("leaves the files when the disk is full or takes nothing any more", async () => {
    for (const error of ["ENOSPC", "EROFS"]) {
      const { folder, edits } = await songs();
      await core().disk.setFaults({ disk: "refusing", dir: folder, needs: "write", error });
      const job = await stopped(core(), (await submitOperations(core(), edits)).id);
      expect([job.status, job.result?.warnings?.length ?? 0]).not.toEqual(["succeeded", 0]);
      expect(await stateOf(folder)).toEqual(["old", "old"]);
      await core().disk.setFaults();
      expect((await readdir(folder)).sort()).toEqual([...SONGS]);
    }
  });
});
