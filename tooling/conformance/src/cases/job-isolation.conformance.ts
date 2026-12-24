import { existsSync, watch } from "node:fs";
import { mkdir, open, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { at, submitOperations } from "../harness/operations.ts";
import { freeze, untilGone, workerOf } from "../harness/processes.ts";
import {
  answer,
  change,
  inMedia,
  jobIn,
  makePlan,
  resume,
  stopped,
  submit,
  succeeded,
} from "../harness/requests.ts";
import { until } from "../harness/until.ts";

/**
 * Jobs run in processes of their own (brief 15.2): one that crashes, hangs or is cancelled harms neither the
 * server nor another job, and a job that ran when its server died goes on after the next start.
 */
describe("the worker of a job", { timeout: 60_000 }, () => {
  const core = useTestedCore({
    plugins: true,
    // The heartbeat limit covers the start of a worker too, also on a busy machine.
    settings: { jobs: { heartbeatTimeoutSeconds: 5, cancelGraceSeconds: 1 } },
  });

  let count = 0;
  /** Copies `new` over `old`: the job asks and its worker waits, alive, idle and at a known step. */
  async function waitingJob(source = (file: string) => writeFile(file, "new")) {
    count += 1;
    const name = `case${count}`;
    const [from, out] = [join(core().media, name, "from"), join(core().media, name, "out")];
    for (const folder of [from, out]) await mkdir(folder, { recursive: true });
    await source(join(from, "a"));
    const target = join(out, "a");
    await writeFile(target, "old");
    const copy = {
      kind: "copy",
      sources: [inMedia(name, "from", "a")],
      targetDir: inMedia(name, "out"),
      conflictPolicy: "ask",
    };
    const { id } = await submit(core(), (await makePlan(core(), "transfer", copy)).id);
    const job = await stopped(core(), id);
    expect(job.question).toMatchObject({ kind: "conflict", target: inMedia(name, "out", "a") });
    return { job, id, out, target, worker: await workerOf(id) };
  }

  async function stillWorks(): Promise<void> {
    count += 1;
    const { id } = await submit(
      core(),
      (await makePlan(core(), "mkdir", { parent: inMedia(), name: `works${count}` })).id,
    );
    succeeded(await stopped(core(), id));
  }

  it("ends with its job", async () => {
    const { job, id, target, worker } = await waitingJob();
    expect((await answer(core(), job, "overwrite")).status).toBe(200);
    succeeded(await jobIn(core(), id, "succeeded", "failed"));
    expect(await readFile(target, "utf8")).toBe("new");
    await untilGone(worker);
  });

  it("gets the content of files a plan writes", async () => {
    const text = `<movie>${"Alien ".repeat(8_000)}</movie>\n`;
    const { id } = await submitOperations(core(), [
      { type: "mkdir", path: at("media", "Alien (1979)") },
      { type: "writeFile", path: at("media", "Alien (1979)", "movie.nfo"), text },
    ]);
    succeeded(await stopped(core(), id));
    expect(await readFile(join(core().media, "Alien (1979)", "movie.nfo"), "utf8")).toBe(text);
  });

  it("fails only its own job when it crashes", async () => {
    const { id, target, worker } = await waitingJob();
    process.kill(worker, "SIGKILL");
    const failed = await jobIn(core(), id, "failed", "succeeded");
    expect(failed.error?.code).toBe("WORKER_CRASHED");
    expect(await readFile(target, "utf8")).toBe("old");
    await stillWorks();
  });

  it("is killed when it sends no more heartbeats", async () => {
    const { id, worker } = await waitingJob();
    await freeze(worker);
    const failed = await jobIn(core(), id, "failed", "succeeded");
    expect(failed.error?.code).toBe("WORKER_UNRESPONSIVE");
    await untilGone(worker);
    await stillWorks();
  });

  it.each(["reacts", "does not react"])("is gone after a cancel, when it %s", async (how) => {
    const { id, out, target, worker } = await waitingJob();
    if (how === "does not react") await freeze(worker);
    expect((await change(core(), "POST", `/jobs/${id}/cancel`)).status).toBe(200);
    await jobIn(core(), id, "cancelled");
    await untilGone(worker);
    expect(await readdir(out)).toEqual(["a"]);
    expect(await readFile(target, "utf8")).toBe("old");
    await stillWorks();
  });

  it("leaves neither a partial file nor a changed target when it is killed in the middle of a write", async () => {
    // Sparse: reading it costs nothing, writing it takes long enough to be cut off.
    const { job, id, out, target, worker } = await waitingJob(async (file) => {
      const handle = await open(file, "w");
      await handle.truncate(512 * 1024 * 1024);
      await handle.close();
    });
    const partial = new Promise<string>((resolve) => {
      const watcher = watch(out, (_event, name) => {
        if (name?.startsWith(".fdash-partial-") !== true) return;
        process.kill(worker, "SIGKILL");
        watcher.close();
        resolve(name);
      });
      // Also when the test fails first: a watcher of a deleted folder reports errors without end.
      onTestFinished(() => watcher.close());
    });
    expect((await answer(core(), job, "overwrite")).status).toBe(200);
    expect(await partial).toMatch(new RegExp(`^\\.fdash-partial-${id}-`));
    const failed = await jobIn(core(), id, "failed", "succeeded");
    expect(failed.error?.code).toBe("WORKER_CRASHED");
    expect(await readdir(out)).toEqual(["a"]);
    expect(await readFile(target, "utf8")).toBe("old");
    await stillWorks();
  });

  it("ends with its server, whose next start removes what it left and lets the job go on", async () => {
    const { id, out, target, worker } = await waitingJob();
    await core().kill();
    await untilGone(worker);
    // What a worker that is killed in the middle of a write leaves.
    const leftover = join(out, `.fdash-partial-${id}-5`);
    await writeFile(leftover, "half");
    await core().startAgain();
    const interrupted = await jobIn(core(), id, "interrupted");
    expect(interrupted.notResumable).toBeUndefined();
    await until(
      () => existsSync(leftover),
      (there) => !there,
    );
    await resume(core(), id);
    const asked = await stopped(core(), id);
    expect((await answer(core(), asked, "overwrite")).status).toBe(200);
    succeeded(await jobIn(core(), id, "succeeded", "failed"));
    expect(await readFile(target, "utf8")).toBe("new");
    expect(await readdir(out)).toEqual(["a"]);
  });
});
