import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type TestedCore, useTestedCore } from "../harness/core.ts";
import { addPlugin, PLUGIN_RUNTIMES, reportOf, runCommand } from "../harness/plugins.ts";
import { inMedia, jobIn, succeeded } from "../harness/requests.ts";
import { until } from "../harness/until.ts";

/** The lines of a plugin in the log of the server, once there are `count`. */
async function said(core: TestedCore, count: number): Promise<Record<string, unknown>[]> {
  const lines = () => core.log().split("\n").slice(0, -1);
  const found = await until(
    () => lines().filter((line) => line.includes("a plugin says")),
    ({ length }) => length >= count,
  );
  return found.map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** What fdash offers a plugin and no other case of the suite needs. */
describe("a plugin", { timeout: 60_000 }, () => {
  const core = useTestedCore({ plugins: true });
  const say = async (command: string, ...names: string[]) =>
    (
      await runCommand(
        core(),
        "message",
        `notes.${command}`,
        names.map((name) => inMedia(name)),
      )
    ).text;
  const kept = async () => JSON.parse(await say("kept")) as unknown;

  it("lists the keys it stored, all or those with a prefix, and removes them", async () => {
    expect(await kept()).toEqual({ all: [], names: [], values: [] });
    await say("keep", "b", "a", "c");
    expect(await kept()).toEqual({
      all: ["name/a", "name/b", "name/c", "other"],
      names: ["name/a", "name/b", "name/c"],
      values: [{ name: "a" }, { name: "b" }, { name: "c" }],
    });
    // Removing one that is not there is no error.
    await say("forget", "b", "missing");
    expect(await kept()).toEqual({
      all: ["name/a", "name/c", "other"],
      names: ["name/a", "name/c"],
      values: [{ name: "a" }, { name: "c" }],
    });
  });

  it("writes to the log of the server under its own name", async () => {
    await say("log");
    const [line, much] = await said(core(), 2);
    expect(line).toMatchObject({ level: 40, pluginId: "notes", msg: "a plugin says" });
    expect(line).not.toHaveProperty("fields");
    // Of more than 64 KiB only the size is told; the line itself stays.
    expect(much).toMatchObject({ level: 40, msg: "a plugin says much", fieldsTooLarge: 64 * 1024 + 2 });
    expect(much).not.toHaveProperty("fields");
    expect(core().log()).not.toContain("below the level of the log");
  });

  it("may leave the rest of a file it began to read", async () => {
    const names = ["one", "two", "three"];
    // Each is more than the link of a process holds, so what is left would block the next one.
    for (const name of names)
      await writeFile(join(core().media, name), name.padEnd(8, "-") + "x".repeat(4 << 20));
    const files = names.map((name) => inMedia(name));
    const { job } = await runCommand(core(), "task", "notes.beginnings", files);
    succeeded(await jobIn(core(), job.id, "succeeded", "failed"));
    expect((await reportOf(core(), job.id)).rows).toEqual([
      { begins: "one-----" },
      { begins: "two-----" },
      { begins: "three---" },
    ]);
  });
});

describe.each(PLUGIN_RUNTIMES)(
  "the fields of a log line of a plugin in %s",
  { timeout: 60_000 },
  (runtime) => {
    const core = useTestedCore({
      plugins: true,
      prepare: ({ plugins }) => addPlugin(plugins, "teller", runtime, { commands: ["log", "start-log"] }),
    });

    it("stand below a name of their own, from its host and from a job", async () => {
      const fields = { count: 3, pluginId: "other", jobId: "other" };
      const line = { level: 40, pluginId: "teller", fields };
      await runCommand(core(), "message", "teller.log");
      const [fromHost] = await said(core(), 1);
      expect(fromHost).toMatchObject(line);
      expect(fromHost).not.toHaveProperty("jobId");

      const { job } = await runCommand(core(), "task", "teller.start-log");
      succeeded(await jobIn(core(), job.id, "succeeded", "failed"));
      const [, fromJob] = await said(core(), 2);
      expect(fromJob).toMatchObject({ ...line, jobId: job.id });
    });
  },
);
