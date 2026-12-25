import { mkdir, open, readdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { type JobDto, JobSchema } from "@fdash-app/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { apiParts, pluginPart } from "../api-coverage/api-parts.ts";
import { useTestedCore } from "../harness/core.ts";
import { listenLocally } from "../harness/listen-locally.ts";
import { addPlugin, carryOut, copyInto, reportOf, runCommand } from "../harness/plugins.ts";
import { processesWith } from "../harness/processes.ts";
import { change, getJob, inMedia, jobIn, succeeded } from "../harness/requests.ts";
import { until } from "../harness/until.ts";

const TASKS = ["hash", "plan", "ask", "kv", "crash", "hang", "escape"];
/** A name that no other core on this machine has, so that its processes can be counted. */
const HANGING = `hanging-${process.pid}`;
const commands = TASKS.map((task) => `task-${task}`);

/** The tasks of a WebAssembly plugin in a real sandbox; those in JavaScript are in `plugin-tasks`. */
describe("a WebAssembly plugin's task", { timeout: 60_000 }, () => {
  const core = useTestedCore({
    plugins: true,
    async prepare({ plugins }) {
      await addPlugin(plugins, "component", "wasm", { commands });
      await addPlugin(plugins, HANGING, "wasm", { commands });
      await addPlugin(plugins, "blind", "wasm", { commands, fs: "none" });
    },
  });
  const start = async (task: string, files = ["a.txt"], plugin = "component"): Promise<JobDto> => {
    const selection = files.map((name) => inMedia(name));
    return (await runCommand(core(), "task", `${plugin}.task-${task}`, selection)).job;
  };
  const ended = (job: JobDto) => jobIn(core(), job.id, "succeeded", "failed");
  const rowsOf = async (job: JobDto) => {
    succeeded(await ended(job));
    return (await reportOf(core(), job.id)).rows;
  };

  beforeAll(async () => {
    await writeFile(join(core().media, "a.txt"), "hello");
    await writeFile(join(core().media, "b.txt"), "bbb");
  });

  it("reads files as streams and leaves a report", async () => {
    const job = await start("hash", ["a.txt", "b.txt"]);
    expect(await rowsOf(job)).toEqual([
      { name: "a.txt", size: 5 },
      { name: "b.txt", size: 3 },
    ]);
    expect((await ended(job)).progress).toMatchObject({ itemsDone: 2, itemsTotal: 2 });
  });

  it("proposes a plan, asks, and keeps data from one run to the next", async () => {
    const planned = await ended(await start("plan"));
    expect(await readdir(core().media)).not.toContain("from-task");
    await carryOut(core(), planned.result?.planId ?? "");
    expect(await readdir(core().media)).toContain("from-task");

    const asking = await jobIn(core(), (await start("ask")).id, "waitingInput", "failed");
    expect(asking.question).toMatchObject({ kind: "choice", title: "Pick" });
    const choice = { questionId: asking.question?.questionId, choice: "b" };
    expect((await change(core(), "POST", `/jobs/${asking.id}/answer`, choice)).status).toBe(200);
    expect(await rowsOf(asking)).toEqual([{ choice: "b" }]);

    for (const runs of [1, 2]) expect(await rowsOf(await start("kv"))).toEqual([{ runs }]);
  });

  it("that crashes or hangs holds up no other job and leaves no process behind", async () => {
    const hanging = await start("hang", ["a.txt"], HANGING);
    await jobIn(core(), hanging.id, "running");
    // The plugin's host has the argument too.
    const processes = async () => (await processesWith(`--fdash-plugin=${HANGING}`)).length;
    const besideHost = (sandboxes: number) =>
      expect.poll(processes, { timeout: 15_000, interval: 200 }).toBe(1 + sandboxes);
    await besideHost(1);
    const { error } = await ended(await start("crash"));
    expect(error).toMatchObject({ code: "PLUGIN_ERROR", details: { reason: "crashed" } });
    await mkdir(join(core().media, "beside"));
    await copyInto(core(), inMedia("b.txt"), "beside");
    expect((await change(core(), "POST", `/jobs/${hanging.id}/cancel`)).status).toBe(200);
    await jobIn(core(), hanging.id, "cancelled");
    await besideHost(0);
  });

  it("reads nothing it was not given", async () => {
    for (const job of [await start("escape"), await start("hash", ["a.txt"], "blind")])
      expect((await ended(job)).error).toMatchObject({ details: { reason: "permissionDenied" } });
  });
});

/** Answers a request with its body. */
const echo = createServer((request, response) => void request.pipe(response));
const echoHost = `127.0.0.1:${await listenLocally(echo)}`;

/** Those a JavaScript plugin calls are noted while the suite runs; a component is asked to call each and tell. */
describe("every function that fdash offers", { timeout: 60_000 }, () => {
  const core = useTestedCore({
    plugins: true,
    prepare: ({ plugins }) =>
      addPlugin(plugins, "component", "wasm", { commands: [], network: [echoHost], uses: ["frame.tasks"] }),
  });
  afterAll(() => void echo.close());

  it("answers a WebAssembly plugin", async () => {
    await writeFile(join(core().media, "a.txt"), "hello");
    const at = (...names: string[]) => ({
      rootId: "media",
      mounts: [],
      segments: names.map((val) => ({ tag: "text", val })),
    });
    const input = { selection: [at(), at("a.txt")], url: `http://${echoHost}/` };
    const key = { "idempotency-key": "every-function" };
    const started = await change(core(), "POST", "/plugins/component/tasks/functions", { input }, key);
    expect(started.status).toBe(200);
    const { id } = JobSchema.parse(await started.json());
    succeeded(await jobIn(core(), id, "succeeded", "failed"));
    const { rows } = await reportOf(core(), id);
    const answers: Record<string, unknown> = Object.fromEntries(
      rows.map((row) => [String(row.function), row.answer]),
    );
    expect(answers).toEqual({
      "log.write": "told",
      "job.progress": "told",
      "kv.set": "done",
      "kv.get": "[1]",
      "kv.list": "functions/a",
      "kv.delete": "done",
      "settings.get": "{}",
      "files.stat": "Some(5)",
      "files.listDir": "1",
      "files.read": "a stream",
      "bytes.read": "el",
      "bytes.cancel": "told",
      "bytes.open": "a stream",
      "bytes.write": "done",
      "bytes.finish": "done",
      "bytes.abort": "told",
      "http.fetch": "200 echo",
      // A task has no output folder and no mount; `builtin-archive-zip` uses them with success.
      "outputs.mkdir": "unsupported",
      "outputs.begin": "unsupported",
      "source.read": "notFound",
    });
    // A question ends the task's run until it is answered: the case above has it.
    const imports = (await apiParts()).filter((part) => part.startsWith("plugin import "));
    const called = [...Object.keys(answers), "job.ask"].map((name) => pluginPart("import", name));
    expect(called.sort()).toEqual(imports.sort());
  });
});

describe("a cancelled job of a WebAssembly plugin", { timeout: 60_000 }, () => {
  const core = useTestedCore({
    plugins: true,
    // Far beyond the case: a job that ends was not killed.
    settings: { jobs: { cancelGraceSeconds: 3_600 } },
    prepare: ({ plugins }) => addPlugin(plugins, "component", "wasm", { commands }),
  });

  it("ends by itself in the middle of a large file", async () => {
    const file = await open(join(core().media, "large.bin"), "w");
    // Holes on Linux; NTFS takes the space.
    await file.truncate(process.platform === "win32" ? 2 ** 32 : 2 ** 36);
    await file.close();
    const { job } = await runCommand(core(), "task", "component.task-hash", [inMedia("large.bin")]);
    await until(
      () => getJob(core(), job.id),
      ({ progress }) => progress?.itemsTotal === 1,
    );
    expect((await change(core(), "POST", `/jobs/${job.id}/cancel`)).status).toBe(200);
    expect((await jobIn(core(), job.id, "cancelled", "succeeded", "failed")).status).toBe("cancelled");
  });
});
