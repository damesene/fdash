import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type TestedCore, useTestedCore } from "../harness/core.ts";
import { processesWith, untilGone } from "../harness/processes.ts";
import { askLines, lineOf, textToken } from "../harness/text-scans.ts";

async function seed(core: TestedCore, name: string): Promise<string> {
  await writeFile(join(core.media, name), "one\ntwo\n");
  return textToken(core, `/media/${name}`);
}

/** The processes of all scans; other files of this suite run cores of their own at the same time. */
const scans = async () => new Set(await processesWith("--fdash-job=scan-"));

/** A scan of a text file is a process of its own, so that a bad disk holds only it up (ADR-0051). */
describe("a scan of a text on a bad disk", { timeout: 60_000 }, () => {
  const core = useTestedCore({
    plugins: true,
    workerDisk: true,
    settings: { jobs: { heartbeatTimeoutSeconds: 5 } },
  });
  it("fails when the disk hangs, and works again when it is back", async () => {
    const token = await seed(core(), "hung.log");
    // The first calls show that the disk is awake; before that it may take any time.
    await core().disk.holdAt({ stopAtCall: "3" });
    const response = await askLines(core(), token, { line: "2" });
    expect(await response.json()).toMatchObject({
      error: { code: "IO_ERROR", details: { reason: "unresponsive" } },
    });
    expect(await lineOf(await askLines(core(), token, { line: "2" }))).toMatchObject({ byte: 4 });
  });

  it("waits for a disk that sleeps", async () => {
    const token = await seed(core(), "asleep.log");
    await core().disk.setFaults({ disk: "asleep", dir: core().media, needs: "read", wake: "7000" });
    const began = performance.now();
    expect(await lineOf(await askLines(core(), token, { line: "2" }))).toMatchObject({ byte: 4 });
    expect(performance.now() - began).toBeGreaterThan(7_000);
  });

  it("fails when its process is killed", async () => {
    const token = await seed(core(), "killed.log");
    await core().disk.holdAt({ stopAtCall: "1" });
    const asked = askLines(core(), token, { line: "2" });
    await core().disk.killHeld();
    const response = await asked;
    const { error } = (await response.json()) as { error: unknown };
    expect(error).toMatchObject({ code: "IO_ERROR", details: { reason: "crashed" } });
  });
});

describe("more scans than may run", { timeout: 60_000 }, () => {
  const core = useTestedCore({
    plugins: true,
    workerDisk: true,
    // None is given up meanwhile.
    settings: { jobs: { heartbeatTimeoutSeconds: 60 } },
  });

  it("wait for a free place, which an ended request leaves", async () => {
    const slow = join(core().media, "slow");
    for (const folder of [slow, join(core().media, "awake")]) await mkdir(folder);
    // One scan at a time counts the lines of a file, so each needs its own.
    const tokens = await Promise.all(["a", "b", "c", "d"].map((name) => seed(core(), `slow/${name}.log`)));
    const before = await scans();
    await core().disk.setFaults({ disk: "asleep", dir: slow, needs: "read", wake: "60000" });
    const stop = new AbortController();
    const four = tokens.map((token) =>
      askLines(core(), token, { line: "2" }, { signal: stop.signal }).catch(() => undefined),
    );
    const own = async () => [...(await scans())].filter((pid) => !before.has(pid));
    await expect.poll(async () => (await own()).length, { timeout: 15_000 }).toBe(4);
    const running = await own();
    // One of another file, on a disk that is awake: it waits only for a free place.
    const other = await seed(core(), "awake/fine.log");
    const fifth = await askLines(core(), other, { line: "2" });
    const reader = fifth.body?.getReader();
    const next = async () => {
      const part: { value?: Uint8Array } | undefined = await reader?.read();
      return part?.value === undefined ? undefined : new TextDecoder().decode(part.value);
    };
    expect(await next()).toBe('{"type":"waiting"}\n');
    stop.abort();
    for (const pid of running) await untilGone(pid);
    await Promise.all(four);
    const rest: string[] = [];
    for (let part = await next(); part !== undefined; part = await next()) rest.push(part);
    expect(rest.join("")).toContain('"type":"end"');
  });
});
