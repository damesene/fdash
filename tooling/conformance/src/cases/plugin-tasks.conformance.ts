import { mkdir, readdir, truncate, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { JobSchema, PlanSchema } from "@fdash-app/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { EventClient } from "../harness/events.ts";
import { addPlugin, carryOut, copyInto, PLUGIN_RUNTIMES, reportOf, runCommand } from "../harness/plugins.ts";
import { change, inMedia, jobIn, refusal } from "../harness/requests.ts";

const MEBIBYTE = 1024 * 1024;

describe.each(PLUGIN_RUNTIMES)("a plugin's task in %s", { timeout: 60_000 }, (runtime) => {
  const core = useTestedCore({
    plugins: true,
    roots: [{ id: "media" }, { id: "films", readOnly: true }],
    prepare: ({ plugins }) =>
      addPlugin(plugins, "twin", runtime, {
        commands: [
          ...["sizes", "plan", "ask", "ends", "reread", "crash", "hang"].map((task) => `start-${task}`),
          "make",
        ],
        uses: ["frame.tasks"],
      }),
  });
  const startByCommand = async (task: string, ...files: string[]) =>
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
    const job = await startByCommand("sizes", "a.txt", "b.txt");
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
    const job = await startByCommand("plan", "a.txt");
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
    const client = await EventClient.welcomed(core());
    const { id } = await startByCommand("ask");
    const { question } = await jobIn(core(), id, "waitingInput", "failed");
    expect(question).toMatchObject({ kind: "choice", title: "Pick", message: "Which one?" });
    const told = await client.next("job.question", ({ payload }) => payload.id === id);
    expect(told.payload.question).toEqual(question);
    client.close();
    const answer = { questionId: question?.questionId, choice: "b" };
    expect((await change(core(), "POST", `/jobs/${id}/answer`, answer)).status).toBe(200);
    await jobIn(core(), id, "succeeded", "failed");
    expect((await reportOf(core(), id)).rows).toEqual([{ choice: "b" }]);
  });

  it("gets the bytes there are when it asks for more, and no error", async () => {
    const { id } = await startByCommand("ends", "a.txt");
    await jobIn(core(), id, "succeeded", "failed");
    const answers = ["5", "2", "0", "0"].map((answer) => ({ answer }));
    expect((await reportOf(core(), id)).rows).toEqual(answers);
  });

  it("hears that a file is no longer what it began to read", async () => {
    const file = join(core().media, "shrinks");
    // More than a plugin may have unread, so that fdash has not read all of it at the question.
    await writeFile(file, Buffer.alloc(8 * MEBIBYTE));
    const { id } = await startByCommand("reread", "shrinks");
    const { question } = await jobIn(core(), id, "waitingInput", "failed");
    await truncate(file, 3 * MEBIBYTE);
    const answer = { questionId: question?.questionId, choice: "on" };
    expect((await change(core(), "POST", `/jobs/${id}/answer`, answer)).status).toBe(200);
    await jobIn(core(), id, "succeeded", "failed");
    expect((await reportOf(core(), id)).rows).toEqual([{ answer: "changed" }, { answer: "changed" }]);
  });

  it("is started by a page of the plugin as a quiet job", async () => {
    // As `taskPath` of the SDK gives it to a task.
    const file = { rootId: "media", mounts: [], segments: [{ tag: "text", val: "a.txt" }] };
    const start = { input: { selection: [file] }, title: "Measuring" };
    const key = { "idempotency-key": `page-task-${runtime}` };
    const answer = async () => {
      const response = await change(core(), "POST", "/plugins/twin/tasks/sizes", start, key);
      expect(response.status).toBe(200);
      return JobSchema.parse(await response.json());
    };
    const { id, label, task } = await answer();
    expect(label).toEqual({ kind: "plugin", pluginId: "twin", title: "Measuring" });
    expect(task).toMatchObject({ pluginId: "twin", taskName: "sizes", quiet: true });
    expect((await answer()).id).toBe(id);
    expect((await jobIn(core(), id, "succeeded", "failed")).status).toBe("succeeded");
    expect((await reportOf(core(), id)).rows).toEqual([{ name: "a.txt", size: 5 }]);
    // One that a command started is not.
    expect((await startByCommand("sizes", "a.txt")).task).not.toHaveProperty("quiet");
  });

  it("learns which folders can be changed", async () => {
    const at = (rootId: string, ...names: string[]) => ({
      rootId,
      mounts: [],
      segments: names.map((val) => ({ tag: "text", val })),
    });
    const start = { input: { selection: [at("media"), at("films"), at("media", "a.txt")] } };
    const key = { "idempotency-key": `folders-${runtime}` };
    const started = await change(core(), "POST", "/plugins/twin/tasks/folders", start, key);
    const { id } = JobSchema.parse(await started.json());
    expect((await jobIn(core(), id, "succeeded", "failed")).status).toBe("succeeded");
    const { rows } = await reportOf(core(), id);
    expect(rows).toEqual([{ writable: true }, { writable: false }, { writable: null }]);
  });

  it("that crashes fails alone", async () => {
    const { id } = await startByCommand("crash");
    await mkdir(join(core().media, "beside"));
    await copyInto(core(), inMedia("b.txt"), "beside");
    const failed = await jobIn(core(), id, "succeeded", "failed");
    expect(failed.status).toBe("failed");
    expect(failed.error).toMatchObject({ code: "PLUGIN_ERROR", details: { reason: "crashed" } });
  });

  it("that hangs is ended by cancelling it, while others run", async () => {
    const hanging = await startByCommand("hang");
    await jobIn(core(), hanging.id, "running");
    const other = await startByCommand("sizes", "a.txt");
    expect((await jobIn(core(), other.id, "succeeded", "failed")).status).toBe("succeeded");
    expect((await change(core(), "POST", `/jobs/${hanging.id}/cancel`)).status).toBe(200);
    expect((await jobIn(core(), hanging.id, "cancelled", "failed")).status).toBe("cancelled");
  });
});
