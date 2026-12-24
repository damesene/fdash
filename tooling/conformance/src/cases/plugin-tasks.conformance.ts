import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PlanSchema } from "@fdash-app/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { addPlugin, carryOut, copyInto, PLUGIN_RUNTIMES, reportOf, runCommand } from "../harness/plugins.ts";
import { change, inMedia, jobIn, refusal } from "../harness/requests.ts";

describe.each(PLUGIN_RUNTIMES)("a plugin's task in %s", { timeout: 60_000 }, (runtime) => {
  const core = useTestedCore({
    plugins: true,
    prepare: ({ plugins }) => addPlugin(plugins, "twin", runtime),
  });
  const start = async (task: string, ...files: string[]) =>
    (
      await runCommand(
        core(),
        "task",
        `twin.start-${task}`,
        files.map((name) => inMedia(name)),
      )
    ).job;

  beforeAll(async () => {
    await writeFile(join(core().media, "a.txt"), "hello");
    await writeFile(join(core().media, "b.txt"), "bbb");
  });

  it("reads files in a job and leaves a report", async () => {
    const job = await start("sizes", "a.txt", "b.txt");
    const done = await jobIn(core(), job.id, "succeeded", "failed");
    expect(done).toMatchObject({ status: "succeeded", progress: { itemsDone: 2, itemsTotal: 2 } });
    expect(await reportOf(core(), job.id)).toEqual({
      title: "Sizes",
      columns: [
        { id: "name", title: "Name", kind: "text" },
        { id: "size", title: "Size", kind: "number" },
      ],
      rows: [
        { name: "a.txt", size: 5 },
        { name: "b.txt", size: 3 },
      ],
    });
  });

  it("changes nothing itself: its plan waits for the user", async () => {
    const job = await start("plan", "a.txt");
    const { result } = await jobIn(core(), job.id, "succeeded", "failed");
    await refusal(await core().request(`/jobs/${job.id}/report`), 404, "NOT_FOUND");
    const planned = await core().request(`/plans/${result?.planId}`);
    const plan = PlanSchema.parse(await planned.json());
    expect(plan.origin).toEqual({ kind: "plugin", pluginId: "twin" });
    expect(await readdir(core().media)).not.toContain("from-task");
    await carryOut(core(), plan.id);
    expect(await readdir(core().media)).toContain("from-task");
  });

  it("goes on with the answer to its question", async () => {
    const { id } = await start("ask");
    const { question } = await jobIn(core(), id, "waitingInput", "failed");
    expect(question).toMatchObject({ kind: "choice", title: "Pick", message: "Which one?" });
    const answer = { questionId: question?.questionId, choice: "b" };
    expect((await change(core(), "POST", `/jobs/${id}/answer`, answer)).status).toBe(200);
    await jobIn(core(), id, "succeeded", "failed");
    expect((await reportOf(core(), id)).rows).toEqual([{ choice: "b" }]);
  });

  it("that crashes fails alone", async () => {
    const { id } = await start("crash");
    await mkdir(join(core().media, "beside"));
    await copyInto(core(), inMedia("b.txt"), "beside");
    const failed = await jobIn(core(), id, "succeeded", "failed");
    expect(failed.status).toBe("failed");
    expect(failed.error).toMatchObject({ code: "PLUGIN_ERROR", details: { reason: "crashed" } });
  });

  it("that hangs is ended by cancelling it, while others run", async () => {
    const hanging = await start("hang");
    await jobIn(core(), hanging.id, "running");
    const other = await start("sizes", "a.txt");
    expect((await jobIn(core(), other.id, "succeeded", "failed")).status).toBe("succeeded");
    expect((await change(core(), "POST", `/jobs/${hanging.id}/cancel`)).status).toBe(200);
    expect((await jobIn(core(), hanging.id, "cancelled", "failed")).status).toBe("cancelled");
  });
});
