import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { at, submitOperations } from "../harness/operations.ts";
import { retry, stopped, succeeded } from "../harness/requests.ts";

const NAMES = [...Array.from({ length: 200 }, (_, index) => `f${1000 + index}`), "f1100-hang"].sort();

/** A call that never returns holds its thread for good (ADR-0039): the server has to notice. */
describe("a job on a disk that hangs", { timeout: 60_000 }, () => {
  const core = useTestedCore({
    plugins: true,
    workerDisk: true,
    // Covers the start of the worker too.
    settings: { jobs: { heartbeatTimeoutSeconds: 5 } },
  });

  it.each(["copy", "move"] as const)(
    "is killed, and a retry finishes the %s when the disk is back",
    async (type) => {
      const [source, target] = [join(core().media, type, "in"), join(core().media, type, "out")];
      const hung = join(core().media, `${type}.hung`);
      for (const folder of [source, target]) await mkdir(folder, { recursive: true });
      for (const name of NAMES) await writeFile(join(source, name), `content of ${name}`);
      await writeFile(hung, "");
      // Only the target hangs, so the job gets to the middle of its files.
      await core().disk.setFaults({ disk: "hung", dir: target, hung });
      const operations = NAMES.map((name) => ({
        type,
        from: at("media", type, "in", name),
        to: at("media", type, "out", name),
      }));
      let failed = await stopped(core(), (await submitOperations(core(), operations)).id);
      expect(failed.error?.code).toBe("WORKER_UNRESPONSIVE");
      // A busy machine may take so long to start a worker that the server gives it up before its first file.
      // Then another one tries, until one has met the file that hangs.
      while ((await readdir(target)).length === 0) {
        failed = await stopped(core(), (await retry(core(), failed.id)).id);
        expect(failed.error?.code).toBe("WORKER_UNRESPONSIVE");
      }
      const before = await readdir(target);
      expect(before.length).toBeLessThan(NAMES.length);
      expect(before.filter((name) => name.startsWith(".fdash-"))).toEqual([]);

      await rm(hung);
      succeeded(await stopped(core(), (await retry(core(), failed.id)).id));
      expect((await readdir(target)).sort()).toEqual(NAMES);
      expect(await readFile(join(target, "f1100-hang"), "utf8")).toBe("content of f1100-hang");
      expect(await readdir(source)).toHaveLength(type === "move" ? 0 : NAMES.length);
    },
  );
});
