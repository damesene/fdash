import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startTestedCore, type TestedCore } from "../harness/core.ts";
import { addPlugin, carryOut, PLUGIN_RUNTIMES, reportOf, runCommand } from "../harness/plugins.ts";
import { inMedia, jobIn, stopped, submit, succeeded } from "../harness/requests.ts";

/** Larger than what is read as a whole when it is opened, so its first piece fails while the plugin reads. */
const LARGE_BYTES = 4 * 1024 * 1024;

/** What a disk refuses reaches the code of a plugin as a code it can act on (docs/plugins.md). */
describe.each(PLUGIN_RUNTIMES)("a plugin in %s on a disk that refuses", { timeout: 60_000 }, (runtime) => {
  async function onDisk(work: (core: TestedCore) => Promise<void>): Promise<void> {
    const commands = ["start-codes", "make"];
    const core = await startTestedCore({
      plugins: true,
      workerDisk: true,
      prepare: ({ plugins }) => addPlugin(plugins, "twin", runtime, { commands }),
    });
    try {
      await writeFile(join(core.media, "small"), "content");
      await writeFile(join(core.media, "large"), Buffer.alloc(LARGE_BYTES));
      await work(core);
    } finally {
      await core.stop();
    }
  }
  const planned = async (core: TestedCore) =>
    (await runCommand(core, "plan", "twin.make", [inMedia("small")])).plan.id;

  it("hears that there is no room, or that nothing can be written", async () => {
    await onDisk(async (core) => {
      // fdash makes this folder and the plugin the one inside.
      const folder = join(core.media, "from-operation");
      for (const [error, reason] of [
        ["ENOSPC", "noSpace"],
        ["EROFS", "permissionDenied"],
      ] as const) {
        const dir = join(folder, "inside");
        await core.disk.setFaults({ disk: "refusing", dir, needs: "write", error });
        const failed = await stopped(core, (await submit(core, await planned(core))).id);
        expect(failed.error).toMatchObject({ code: "PLUGIN_ERROR", details: { pluginId: "twin", reason } });
        expect(await readdir(core.media)).toEqual(["large", "small"]);
      }
      await core.disk.setFaults();
      await carryOut(core, await planned(core));
      expect(await readdir(folder)).toEqual(["inside"]);
    });
  });

  it("hears that a file is held, when it opens it and while it reads", async () => {
    await onDisk(async (core) => {
      for (const error of ["EBUSY", "ETXTBSY"]) {
        await core.disk.setFaults({ disk: "refusing", dir: core.media, needs: "read", error });
        const files = [inMedia("small"), inMedia("large")];
        const { job } = await runCommand(core, "task", "twin.start-codes", files);
        succeeded(await jobIn(core, job.id, "succeeded", "failed"));
        expect((await reportOf(core, job.id)).rows).toEqual([{ answer: "busy" }, { answer: "busy" }]);
      }
    });
  });
});
