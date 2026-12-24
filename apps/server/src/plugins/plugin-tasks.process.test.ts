import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { processCommandLines, WORKER_JOB_ARG } from "@fdash-app/adapters-node";
import { testPath as p } from "@fdash-app/application/testing";
import type { Core } from "@fdash-app/core-api";
import { domainError, err, type JobId, OWNER_IDENTITY, ok, unwrap } from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createIsolationCore, type IsolationCore, untilStatus } from "../test-support/isolation-core.ts";
import { TEST_PLUGIN_RUNTIMES, writeTestPlugin } from "../test-support/plugin-fixtures.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";

const context = (selection: readonly string[]) => ({
  selection: selection.map((path) => p(path)),
  cwd: p("/media/docs"),
  layout: "dual",
  pointer: "fine",
});

/** Process ids whose command line mentions `text` (the plugin's folder for sandboxes). */
async function processesWith(text: string): Promise<number[]> {
  return (await processCommandLines())
    .filter(({ args }) => args.some((arg) => arg.includes(text)))
    .map(({ pid }) => pid);
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Plugin tasks as jobs (brief 8.1, ADR-0013, ADR-0024): the plugin's task code runs in a sandbox
 * process started by a real job worker. A task that crashes or hangs affects neither the server
 * nor other jobs, every task is killable, and it reads only the roots its owner may read. The same
 * for JavaScript plugins and WebAssembly components (ADR-0037).
 */
describe.each(TEST_PLUGIN_RUNTIMES)(
  "%s plugin tasks in sandbox processes",
  { timeout: 30_000 },
  (runtime) => {
    let dir: TempDir;
    let isolated: IsolationCore | undefined;

    beforeEach(() => {
      dir = createTempDir("plugin-tasks");
      mkdirSync(join(dir.path, "media", "docs"), { recursive: true });
      mkdirSync(join(dir.path, "media", "out"));
      mkdirSync(join(dir.path, "secret"));
      writeFileSync(join(dir.path, "media", "docs", "a.txt"), "hello");
      writeFileSync(join(dir.path, "media", "docs", "b.txt"), "bbb");
      writeFileSync(join(dir.path, "secret", "s.txt"), "secret");
      writeTestPlugin(join(dir.path, "builtin"), "tasky", { runtime });
      writeTestPlugin(join(dir.path, "builtin"), "blind", { fs: "none", runtime });
    });

    afterEach(async () => {
      await isolated?.close();
      isolated = undefined;
      dir.remove();
    });

    async function start(): Promise<Core> {
      isolated = await createIsolationCore(dir.path, {
        builtinPluginsDir: join(dir.path, "builtin"),
        extraRoots: ["secret"],
        // The owner may not read the root `secret`.
        access: {
          check: async (_identity, _action, resource) =>
            (resource.kind === "root" && resource.rootId === "secret") ||
            (resource.kind === "path" && resource.path.rootId === "secret")
              ? err(domainError("PERMISSION_DENIED", "Not yours"))
              : ok(),
        },
      });
      return isolated.core;
    }

    async function runTask(core: Core, task: string, selection = ["/media/docs/a.txt"], plugin = "tasky") {
      const outcome = unwrap(
        await core.useCases.invokePluginCommand.execute(
          OWNER_IDENTITY,
          plugin,
          `${plugin}.task-${task}`,
          context(selection),
        ),
      );
      if (outcome.type !== "task") throw new Error(`expected a task, got ${outcome.type}`);
      return outcome.job.job.id;
    }

    async function copyJob(core: Core): Promise<JobId> {
      const stored = unwrap(
        await core.useCases.preparePlan.execute(OWNER_IDENTITY, {
          kind: "copy",
          sources: [p("/media/docs/b.txt")],
          targetDir: p("/media/out"),
          conflictPolicy: "ask",
        }),
      );
      return unwrap(await core.useCases.submitPlan.execute(OWNER_IDENTITY, stored.plan.id)).job.id;
    }

    it("runs a task that streams two files and stores its report", async () => {
      const core = await start();
      const id = await runTask(core, "hash", ["/media/docs/a.txt", "/media/docs/b.txt"]);
      const done = await untilStatus(core, id, ["succeeded", "failed"]);
      expect(done.job.status, JSON.stringify(done.job.error)).toBe("succeeded");
      expect(done.job.task?.pluginVersion).toBe("1.0.0");
      expect(done.job.progress).toMatchObject({ itemsDone: 2, itemsTotal: 2 });
      expect(unwrap(await core.useCases.getJobReport.execute(OWNER_IDENTITY, id)).rows).toEqual([
        { name: "a.txt", size: 5 },
        { name: "b.txt", size: 3 },
      ]);
    });

    it("stores a task's plan for the preview; confirming it runs it", async () => {
      const core = await start();
      const id = await runTask(core, "plan");
      const done = await untilStatus(core, id, ["succeeded", "failed"]);
      const planId = done.job.result?.planId;
      if (planId === undefined) throw new Error(`no plan: ${JSON.stringify(done.job)}`);
      const stored = unwrap(await core.useCases.getPlan.execute(OWNER_IDENTITY, planId));
      expect(stored.plan.origin).toEqual({ kind: "plugin", pluginId: "tasky" });
      expect(existsSync(join(dir.path, "media", "from-task"))).toBe(false);
      const job = unwrap(await core.useCases.submitPlan.execute(OWNER_IDENTITY, planId)).job;
      expect((await untilStatus(core, job.id, ["succeeded", "failed"])).job.status).toBe("succeeded");
      expect(existsSync(join(dir.path, "media", "from-task"))).toBe(true);
    });

    it("asks the user and goes on with the answer; keeps plugin data in the server's store", async () => {
      const core = await start();
      const id = await runTask(core, "ask");
      const waiting = await untilStatus(core, id, ["waitingInput", "failed"]);
      expect(waiting.question).toMatchObject({ kind: "choice", title: "Pick" });
      const questionId = waiting.question?.questionId ?? "";
      unwrap(await core.useCases.answerJob.execute(OWNER_IDENTITY, id, { questionId, choice: "b" }));
      await untilStatus(core, id, ["succeeded"]);
      expect(unwrap(await core.useCases.getJobReport.execute(OWNER_IDENTITY, id)).rows).toEqual([
        { choice: "b" },
      ]);
      for (const runs of [1, 2]) {
        const counted = await runTask(core, "kv");
        await untilStatus(core, counted, ["succeeded"]);
        expect(unwrap(await core.useCases.getJobReport.execute(OWNER_IDENTITY, counted)).rows).toEqual([
          { runs },
        ]);
      }
    });

    it("fails a crashing task without affecting the server or a running copy", async () => {
      const core = await start();
      const crashing = await runTask(core, "crash");
      const copying = await copyJob(core);
      const failed = await untilStatus(core, crashing, ["failed", "succeeded"]);
      expect(failed.job.error).toMatchObject({ code: "PLUGIN_ERROR", details: { reason: "crashed" } });
      expect((await untilStatus(core, copying, ["succeeded", "failed"])).job.status).toBe("succeeded");
      expect((await core.useCases.listRoots.execute(OWNER_IDENTITY)).length).toBeGreaterThan(0);
    });

    it("kills a hanging task on cancel, sandbox included, while other tasks run", async () => {
      const core = await start();
      const folder = join(dir.path, "builtin", "tasky");
      // The plugin's host process runs the commands and has the folder in its arguments too.
      expect(
        unwrap(
          await core.useCases.invokePluginCommand.execute(OWNER_IDENTITY, "tasky", "tasky.echo", context([])),
        ),
      ).toMatchObject({ text: "selected 0" });
      const hosts = await processesWith(folder);
      expect(hosts).toHaveLength(1);
      const [hostPid] = hosts;
      const hanging = await runTask(core, "hang");
      await untilStatus(core, hanging, ["running"]);
      const sandboxes = async () => (await processesWith(folder)).filter((pid) => pid !== hostPid);
      const until = Date.now() + 10_000;
      while ((await sandboxes()).length < 1 && Date.now() < until)
        await new Promise((r) => setTimeout(r, 50));
      expect(await sandboxes()).toHaveLength(1);
      const other = await runTask(core, "hash");
      expect((await untilStatus(core, other, ["succeeded", "failed"])).job.status).toBe("succeeded");
      unwrap(await core.useCases.cancelJob.execute(OWNER_IDENTITY, hanging));
      expect((await untilStatus(core, hanging, ["cancelled", "failed"], 20_000)).job.status).toBe(
        "cancelled",
      );
      const gone = Date.now() + 5_000;
      while ((await sandboxes()).length > 0 && Date.now() < gone) await new Promise((r) => setTimeout(r, 50));
      expect(await sandboxes()).toEqual([]);
      expect(await processesWith(folder)).toEqual([hostPid]);
    });

    // A WebAssembly component has no process id and no file access to try (ADR-0037).
    if (runtime === "js") {
      it("ends a hanging sandbox whose worker was killed, and no other one", async () => {
        const core = await start();
        /** The task's job and the process of its sandbox, which hears nothing any more. */
        const hang = async () => {
          const id = await runTask(core, "tell-and-hang");
          const told = async () =>
            unwrap(await core.useCases.getJob.execute(OWNER_IDENTITY, id)).job.progress.itemsTotal ?? 0;
          await expect.poll(told, { timeout: 15_000 }).toBeGreaterThan(0);
          await new Promise((looping) => setTimeout(looping, 200));
          return { id, sandbox: await told() };
        };
        const [killed, spared] = [await hang(), await hang()];
        const [worker] = await processesWith(`${WORKER_JOB_ARG}${killed.id}`);
        if (worker === undefined) throw new Error("no worker");
        try {
          process.kill(worker, "SIGKILL");
          const failed = await untilStatus(core, killed.id, ["failed", "succeeded"]);
          expect(failed.job.error?.code).toBe("WORKER_CRASHED");
          await expect.poll(() => isRunning(killed.sandbox), { timeout: 10_000 }).toBe(false);
          expect(isRunning(spared.sandbox)).toBe(true);
          unwrap(await core.useCases.cancelJob.execute(OWNER_IDENTITY, spared.id));
          await untilStatus(core, spared.id, ["cancelled"], 20_000);
        } finally {
          for (const { sandbox } of [killed, spared])
            if (isRunning(sandbox)) process.kill(sandbox, "SIGKILL");
        }
      });

      it("runs task code in its own process, unable to write", async () => {
        const core = await start();
        const pid = await runTask(core, "pid");
        await untilStatus(core, pid, ["succeeded"]);
        const [row] = unwrap(await core.useCases.getJobReport.execute(OWNER_IDENTITY, pid)).rows;
        expect(row?.pid).not.toBe(process.pid);
        const write = await untilStatus(core, await runTask(core, "write"), ["failed", "succeeded"]);
        expect(write.job.status).toBe("failed");
        expect(existsSync(join(dir.path, "builtin", "tasky", "out.txt"))).toBe(false);
      });
    }

    it("runs task code unable to read roots it was not given", async () => {
      const core = await start();
      const escaped = await untilStatus(core, await runTask(core, "escape"), ["failed", "succeeded"]);
      expect(escaped.job.error).toMatchObject({ details: { reason: "permissionDenied" } });
      const blind = await untilStatus(core, await runTask(core, "hash", ["/media/docs/a.txt"], "blind"), [
        "failed",
        "succeeded",
      ]);
      expect(blind.job.error).toMatchObject({ details: { reason: "permissionDenied" } });
    });
  },
);
