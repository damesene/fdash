import { mkdir } from "node:fs/promises";
import { formatPathText, formatSegmentText, UploadFileResponseSchema } from "@fdash-app/contracts";
import { removePath, writeBigFile } from "../fixtures.ts";
import { streamDownload, streamUpload } from "../http-stream.ts";
import { type BenchContext, diskPath, FIXTURES, type Scenario, vfsPath } from "../scenario.ts";
import { mibPerSecond } from "../stats.ts";

const CHECKSUM_PLUGIN = "checksum";
const CHECKSUM_COMMAND = "checksum.sha256";

const prepareBigRead = (context: BenchContext) =>
  writeBigFile(diskPath(context.roots.a, FIXTURES.bigRead), context.sizes.bigReadBytes, context.pattern);

const workDir = async (context: BenchContext) => {
  await removePath(diskPath(context.roots.a, FIXTURES.work));
  await mkdir(diskPath(context.roots.a, FIXTURES.work), { recursive: true });
};
const clearWork = (context: BenchContext) => removePath(diskPath(context.roots.a, FIXTURES.work));

export const byteScenarios: readonly Scenario[] = [
  {
    id: "checksum-big-file",
    title: "SHA-256 of a 1 GiB file (plugin task job)",
    heavy: true,
    units: { ms: "ms", mibPerSecond: "MiB/s" },
    parameters: (sizes) => ({ bytes: sizes.bigReadBytes, plugin: CHECKSUM_PLUGIN }),
    async unsupported(context) {
      const { plugins } = await context.api.call("listPlugins");
      const plugin = plugins.find((candidate) => candidate.id === CHECKSUM_PLUGIN);
      if (plugin === undefined)
        return `the core has no '${CHECKSUM_PLUGIN}' plugin (build plugins/checksum first)`;
      if (plugin.status !== "enabled") return `the '${CHECKSUM_PLUGIN}' plugin is ${plugin.status}`;
      return plugin.commands.some((command) => command.id === CHECKSUM_COMMAND)
        ? undefined
        : `the '${CHECKSUM_PLUGIN}' plugin has no command ${CHECKSUM_COMMAND}`;
    },
    prepare: prepareBigRead,
    async run(context) {
      const started = performance.now();
      const result = await context.api.call("invokePluginCommand", {
        params: { id: CHECKSUM_PLUGIN, commandId: CHECKSUM_COMMAND },
        body: {
          selection: [vfsPath(context.roots.a, FIXTURES.bigRead)],
          cwd: vfsPath(context.roots.a),
          layout: "dual",
          pointer: "fine",
        },
      });
      if (result.type !== "task")
        throw new Error(`the checksum command answered '${result.type}', not a task`);
      await context.events.waitForJob(result.job.id, context.jobTimeoutMs);
      const ms = performance.now() - started;
      return { ms, mibPerSecond: mibPerSecond(context.sizes.bigReadBytes, ms) };
    },
  },
  {
    id: "download-big-file",
    title: "Download a 1 GiB file over HTTP (GET /fs/content)",
    heavy: true,
    units: { ms: "ms", firstByteMs: "ms", mibPerSecond: "MiB/s" },
    parameters: (sizes) => ({ bytes: sizes.bigReadBytes }),
    prepare: prepareBigRead,
    async run(context) {
      const url = context.api.url("content", {
        query: { path: formatPathText(vfsPath(context.roots.a, FIXTURES.bigRead)) },
      });
      const timing = await streamDownload(url);
      if (timing.bytes !== context.sizes.bigReadBytes) {
        throw new Error(`downloaded ${timing.bytes} bytes, expected ${context.sizes.bigReadBytes}`);
      }
      return {
        ms: timing.totalMs,
        firstByteMs: timing.firstByteMs,
        mibPerSecond: mibPerSecond(timing.bytes, timing.totalMs),
      };
    },
    cleanup: (context) => removePath(diskPath(context.roots.a, FIXTURES.bigRead)),
  },
  {
    id: "upload-put",
    title: "Upload 512 MiB with PUT /fs/upload",
    heavy: true,
    units: { ms: "ms", mibPerSecond: "MiB/s" },
    parameters: (sizes) => ({ bytes: sizes.uploadBytes }),
    before: workDir,
    async run(context, repetition) {
      const url = context.api.url("upload", {
        query: {
          dir: formatPathText(vfsPath(context.roots.a, FIXTURES.work)),
          name: formatSegmentText(`upload-${repetition}.bin`),
          conflict: "overwrite",
        },
      });
      const started = performance.now();
      await streamUpload(url, context.sizes.uploadBytes, context.pattern);
      const ms = performance.now() - started;
      return { ms, mibPerSecond: mibPerSecond(context.sizes.uploadBytes, ms) };
    },
    after: clearWork,
    cleanup: clearWork,
  },
  {
    id: "upload-job",
    title: "Upload 512 MiB as an upload job (POST /jobs/upload, PUT /jobs/:id/files/0)",
    heavy: true,
    units: { ms: "ms", mibPerSecond: "MiB/s" },
    parameters: (sizes) => ({ bytes: sizes.uploadBytes }),
    before: workDir,
    async run(context, repetition) {
      const started = performance.now();
      const created = await context.api.call("createUploadJob", {
        body: {
          targetDir: vfsPath(context.roots.a, FIXTURES.work),
          files: [{ path: [`upload-${repetition}.bin`], size: context.sizes.uploadBytes }],
          folders: [],
          conflictPolicy: "overwrite",
        },
      });
      if (created.outcome !== "started") throw new Error("the upload job was not started");
      const url = context.api.url("sendUploadFile", { params: { id: created.job.id, index: "0" } });
      UploadFileResponseSchema.parse(await streamUpload(url, context.sizes.uploadBytes, context.pattern));
      await context.events.waitForJob(created.job.id, context.jobTimeoutMs);
      const ms = performance.now() - started;
      return { ms, mibPerSecond: mibPerSecond(context.sizes.uploadBytes, ms) };
    },
    after: clearWork,
    cleanup: clearWork,
  },
];
