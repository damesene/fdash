import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ByteSourceError } from "@fdash-app/application";
import { testPath as p } from "@fdash-app/application/testing";
import type { Core } from "@fdash-app/core-api";
import { OWNER_IDENTITY, unwrap } from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeConcatPlugin } from "../test-support/download-plugin-fixture.ts";
import { createIsolationCore, type IsolationCore, untilStatus } from "../test-support/isolation-core.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";

/** Size of the file whose download is timed (MiB); `FDASH_DOWNLOAD_MEASURE_MB` sets a larger one. */
// biome-ignore lint/style/noProcessEnv: test-only knob to time a larger download for ADR-0033.
const MEASURED_MIB = Number(process.env.FDASH_DOWNLOAD_MEASURE_MB ?? "16");

/**
 * Downloads of folders and several items in real processes (ADR-0033): the plugin operation of
 * the download role runs in a sandbox of a worker, its file comes to the server on the worker's
 * binary stream and nothing is written to disk. Stopping the reader cancels the job; a plugin that
 * fails ends the bytes with its error.
 */
describe("downloads in real processes", { timeout: 60_000 }, () => {
  let dir: TempDir;
  let isolated: IsolationCore | undefined;

  beforeEach(() => {
    dir = createTempDir("plugin-downloads");
    mkdirSync(join(dir.path, "media", "photos", "trip"), { recursive: true });
    writeFileSync(join(dir.path, "media", "photos", "a.txt"), "AAA");
    writeFileSync(join(dir.path, "media", "photos", "trip", "b.txt"), "BB");
    writeFileSync(join(dir.path, "media", "photos", "z.txt"), "Z");
    mkdirSync(join(dir.path, "media", "broken"), { recursive: true });
    writeFileSync(join(dir.path, "media", "broken", "a.txt"), "before");
    writeFileSync(join(dir.path, "media", "broken", "__fail"), "");
    writeConcatPlugin(join(dir.path, "builtin"));
  });

  afterEach(async () => {
    await isolated?.close();
    isolated = undefined;
    dir.remove();
  });

  async function start(): Promise<Core> {
    isolated = await createIsolationCore(dir.path, { builtinPluginsDir: join(dir.path, "builtin") });
    return isolated.core;
  }

  async function open(core: Core, ...sources: string[]) {
    const job = unwrap(
      await core.useCases.createDownloadJob.execute(OWNER_IDENTITY, {
        sources: sources.map(p),
        pluginId: "concat",
        operationId: "concat",
      }),
    );
    return { job, file: unwrap(await core.useCases.openDownload.execute(OWNER_IDENTITY, job.id)) };
  }

  async function read(bytes: AsyncIterable<Uint8Array>): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of bytes) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
  }

  it("streams the plugin's file of a folder from its sandbox, writing nothing to disk", async () => {
    const core = await start();
    const { job, file } = await open(core, "/media/photos");
    expect(file).toMatchObject({ fileName: "photos.cat", mime: "application/octet-stream" });
    expect((await read(file.bytes)).toString()).toBe("AAABBZ");
    const done = await untilStatus(core, job.id, ["succeeded", "failed"]);
    expect(done.job.status, JSON.stringify(done.job.error)).toBe("succeeded");
    expect(done.job.label).toMatchObject({ kind: "download", fileName: "photos.cat" });
  });

  it("names several items' file after their folder", async () => {
    const core = await start();
    const { job, file } = await open(core, "/media/photos/a.txt", "/media/photos/z.txt");
    expect(file.fileName).toBe("photos.cat");
    expect((await read(file.bytes)).toString()).toBe("AAAZ");
    expect((await untilStatus(core, job.id, ["succeeded", "failed"])).job.status).toBe("succeeded");
  });

  it("ends the bytes with the plugin's error when it fails, and fails the job", async () => {
    const core = await start();
    const { job, file } = await open(core, "/media/broken");
    const failure = await read(file.bytes).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ByteSourceError);
    const done = await untilStatus(core, job.id, ["succeeded", "failed"]);
    expect(done.job.status).toBe("failed");
    expect((failure as ByteSourceError).error.code).toBe(done.job.error?.code);
  });

  it("cancels the job when the reader stops early", async () => {
    writeFileSync(join(dir.path, "media", "photos", "big.bin"), Buffer.alloc(64 * 1024 * 1024, 7));
    const core = await start();
    const { job, file } = await open(core, "/media/photos");
    for await (const _chunk of file.bytes) break;
    const done = await untilStatus(core, job.id, ["cancelled", "succeeded", "failed"]);
    expect(done.job.status).toBe("cancelled");
  });

  it(`measures the throughput of a ${MEASURED_MIB} MiB file through sandbox, worker and server`, async () => {
    const size = MEASURED_MIB * 1024 * 1024;
    mkdirSync(join(dir.path, "media", "big"));
    writeFileSync(join(dir.path, "media", "big", "data.bin"), Buffer.alloc(size, 1));
    const core = await start();
    const startedAt = performance.now();
    const { job, file } = await open(core, "/media/big");
    let received = 0;
    let firstByteAt: number | undefined;
    for await (const chunk of file.bytes) {
      firstByteAt ??= performance.now();
      received += chunk.byteLength;
    }
    const endedAt = performance.now();
    expect(received).toBe(size);
    expect((await untilStatus(core, job.id, ["succeeded", "failed"])).job.status).toBe("succeeded");
    // Recorded in ADR-0033; printed so a run with a larger size can be read off.
    const streamed = (endedAt - (firstByteAt ?? startedAt)) / 1000;
    // biome-ignore lint/suspicious/noConsole: the probe reports its measurement for ADR-0033.
    console.info(
      `download: first byte after ${((firstByteAt ?? endedAt) - startedAt).toFixed(0)} ms, ` +
        `${(MEASURED_MIB / streamed).toFixed(0)} MiB/s streaming, ` +
        `${(MEASURED_MIB / ((endedAt - startedAt) / 1000)).toFixed(0)} MiB/s overall (${MEASURED_MIB} MiB)`,
    );
  });
});
