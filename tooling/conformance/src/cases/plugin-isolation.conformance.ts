import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { addPlugin, PLUGIN_RUNTIMES, pluginOf, runCommand, sendCommand } from "../harness/plugins.ts";
import { change, inMedia, jobIn, makePlan, refusal, submit } from "../harness/requests.ts";

/** What one plugin does wrong must not reach the core, a job or another plugin (brief 8.1, 8.10). */
describe.each(PLUGIN_RUNTIMES)("a broken plugin in %s", { timeout: 60_000 }, (runtime) => {
  const core = useTestedCore({
    plugins: true,
    settings: { plugins: { callTimeoutSeconds: 5 } },
    async prepare({ plugins, media }) {
      for (const id of ["hung", "crashy", "steady"]) await addPlugin(plugins, id, runtime);
      for (const folder of ["in", "out"]) await mkdir(join(media, folder));
      await writeFile(join(media, "in", "a.txt"), "new");
      await writeFile(join(media, "in", "b.txt"), "bbb");
      await writeFile(join(media, "out", "a.txt"), "old");
    },
  });
  const copy = async (name: string) => {
    const sources = [inMedia("in", name)];
    const transfer = { kind: "copy", sources, targetDir: inMedia("out"), conflictPolicy: "ask" };
    return submit(core(), (await makePlan(core(), "transfer", transfer)).id);
  };
  const steadyAnswers = async () =>
    expect((await runCommand(core(), "message", "steady.echo")).text).toBe("selected 0");

  it("that hangs holds up neither the core, nor a job, nor another plugin", async () => {
    await steadyAnswers();
    // Its worker lives all the time: it waits for an answer.
    const { id: waiting } = await copy("a.txt");
    await jobIn(core(), waiting, "waitingInput");

    let ended = false;
    const hanging = sendCommand(core(), "hung.hang").finally(() => {
      ended = true;
    });
    await steadyAnswers();
    expect((await pluginOf(core(), "hung"))?.status).toBe("enabled");
    await jobIn(core(), (await copy("b.txt")).id, "succeeded");
    expect(await readFile(join(core().media, "out", "b.txt"), "utf8")).toBe("bbb");
    expect(ended).toBe(false);

    const { details } = await refusal(await hanging, 502, "PLUGIN_ERROR");
    expect(details).toMatchObject({ reason: "timeout" });
    await jobIn(core(), waiting, "waitingInput");
    expect((await change(core(), "POST", `/jobs/${waiting}/cancel`)).status).toBe(200);
    await jobIn(core(), waiting, "cancelled");
    expect(await readFile(join(core().media, "out", "a.txt"), "utf8")).toBe("old");
  });

  it("that crashes three times is disabled until the user enables it again", async () => {
    const answers = async () => (await sendCommand(core(), "crashy.echo")).status;
    for (const crash of [1, 2, 3]) {
      // It waits longer after each crash before it starts again.
      await expect.poll(answers, { timeout: 15_000, interval: 200 }).toBe(200);
      expect((await pluginOf(core(), "crashy"))?.status).toBe("enabled");
      const { details } = await refusal(await sendCommand(core(), "crashy.crash"), 502, "PLUGIN_ERROR");
      expect(details, `crash ${crash}`).toMatchObject({ reason: "crashed" });
    }
    // The end of the process is counted after the call was answered.
    await expect.poll(async () => (await pluginOf(core(), "crashy"))?.status).toBe("autoDisabled");
    expect((await pluginOf(core(), "crashy"))?.reason).toMatch(
      /^Disabled after 3 failures within 10 minutes/,
    );
    await refusal(await sendCommand(core(), "crashy.echo"), 502, "PLUGIN_ERROR");
    await steadyAnswers();

    expect((await change(core(), "POST", "/plugins/crashy/enable")).status).toBe(200);
    expect(await answers()).toBe(200);
  });
});
