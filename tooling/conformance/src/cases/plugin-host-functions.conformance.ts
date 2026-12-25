import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { reportOf, runCommand } from "../harness/plugins.ts";
import { inMedia, jobIn, succeeded } from "../harness/requests.ts";
import { until } from "../harness/until.ts";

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
    const lines = () =>
      core()
        .log()
        .split("\n")
        .filter((line) => line.includes("a plugin says"));
    const [line = ""] = await until(lines, ({ length }) => length > 0);
    // The third argument, the fields, is not written by the core yet, so nothing is said about it here.
    expect(JSON.parse(line)).toMatchObject({ level: 40, pluginId: "notes", msg: "a plugin says" });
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
