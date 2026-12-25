import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import {
  answersOfEveryFunction,
  EVERY_FUNCTION,
  inputOf,
  rowsOfTask,
  startEcho,
} from "../harness/every-function.ts";
import { addPlugin, carryOut, reportOf, runCommand } from "../harness/plugins.ts";
import { change, inMedia, jobIn, succeeded } from "../harness/requests.ts";
import { REPOSITORY } from "../harness/target.ts";
import { until } from "../harness/until.ts";

/** A file for each supported version, in the folder of its line; `pnpm api:update --release` puts the component beside. */
const VERSIONS = "packages/contracts/api/plugin";

async function supportedVersions() {
  const files = await readdir(join(REPOSITORY, VERSIONS), { recursive: true });
  const fingerprints = files
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".json"));
  return Promise.all(
    fingerprints.map(async (file) => {
      const text = await readFile(join(REPOSITORY, VERSIONS, file), "utf8");
      const { version, released } = JSON.parse(text) as { version: string; released: string | null };
      const kept = `${VERSIONS}/${file.replace(/json$/, "wasm")}`;
      const code = released === null ? "tooling/wasm-test-plugin/plugin.wasm" : kept;
      return { version, code, id: `made-for-${version.replaceAll(".", "-")}` };
    }),
  );
}

const TASKS = ["hash", "plan", "ask", "kv", "log"];
const commands = ["echo", "plan", ...TASKS.map((task) => `task-${task}`)];
const versions = await supportedVersions();
const echo = await startEcho();

/** What an author built and does not build again keeps working while fdash supports its version of the plugin API. */
describe("a WebAssembly plugin built for a supported version", { timeout: 60_000 }, () => {
  const core = useTestedCore({
    plugins: true,
    async prepare({ plugins }) {
      for (const { id, code, version } of versions)
        await addPlugin(plugins, id, "wasm", {
          ...{ commands, code, api: version, network: [echo.host], uses: ["frame.tasks"] },
        });
    },
  });
  beforeAll(() => writeFile(join(core().media, "a.txt"), "hello"));
  afterAll(echo.close);

  it("exists", () => expect(versions).not.toEqual([]));

  it.each(versions)("$version: starts, answers and does its tasks", async ({ id }) => {
    const run = async (task: string) =>
      (await runCommand(core(), "task", `${id}.task-${task}`, [inMedia("a.txt")])).job;
    const rowsOf = async (jobId: string) => {
      succeeded(await jobIn(core(), jobId, "succeeded", "failed"));
      return (await reportOf(core(), jobId)).rows;
    };
    expect(await runCommand(core(), "message", `${id}.echo`, [inMedia("a.txt")])).toMatchObject({
      text: "selected 1",
    });

    await rm(join(core().media, "from-task"), { recursive: true, force: true }); // the version before made it
    // Every function that fdash offered then; one that came later is not among them.
    const answers = await answersOfEveryFunction(core(), id, echo.host);
    expect(Object.keys(answers)).not.toEqual([]);
    expect(EVERY_FUNCTION).toMatchObject(answers);

    // Bytes, a plan that fdash carries out, a question and its answer, and stored data.
    expect(await rowsOf((await run("hash")).id)).toEqual([{ name: "a.txt", size: 5 }]);

    const planned = await jobIn(core(), (await run("plan")).id, "succeeded", "failed");
    await carryOut(core(), planned.result?.planId ?? "");
    expect(await readdir(core().media)).toContain("from-task");

    const asking = await jobIn(core(), (await run("ask")).id, "waitingInput", "failed");
    const choice = { questionId: asking.question?.questionId, choice: "b" };
    expect((await change(core(), "POST", `/jobs/${asking.id}/answer`, choice)).status).toBe(200);
    expect(await rowsOf(asking.id)).toEqual([{ choice: "b" }]);

    expect(await rowsOf((await run("kv")).id)).toEqual([{ runs: 1 }]);

    const folders = await rowsOfTask(core(), id, "folders", { ...inputOf("from-task", "a.txt") });
    expect(folders).toEqual([{ writable: true }, { writable: null }]);

    succeeded(await jobIn(core(), (await run("log")).id, "succeeded", "failed"));
    const said = () =>
      core()
        .log()
        .split("\n")
        .filter((line) => line.includes("a plugin says"));
    await until(said, (lines) => lines.some((line) => line.includes(`"pluginId":"${id}"`)));
  });
});
