import { mkdir, utimes, writeFile } from "node:fs/promises";
import { crc32, deflateSync } from "node:zlib";
import { removePath } from "../fixtures.ts";
import {
  endPluginProcess,
  makeThumbnails,
  missingPlugin,
  pluginCommand,
  RENDITIONS_PLUGIN,
} from "../plugin-calls.ts";
import { type BenchContext, diskPath, FIXTURES, type Scenario, vfsPath } from "../scenario.ts";

/** A plugin with server code, and a call that needs its process but gives it next to nothing to do. */
interface ServerPlugin {
  readonly id: string;
  wake(context: BenchContext): Promise<void>;
}

/** A command without a selection only answers what to select. */
const asksForSelection = (id: string, commandId: string): ServerPlugin => ({
  id,
  async wake(context) {
    const { type } = await pluginCommand(context, id, commandId, []);
    if (type !== "message") throw new Error(`${commandId} without a selection answered '${type}'`);
  },
});

const PLUGINS: readonly ServerPlugin[] = [
  asksForSelection("checksum", "checksum.sha256"),
  asksForSelection("archive-zip", "archive-zip.pack"),
  {
    id: RENDITIONS_PLUGIN,
    async wake(context) {
      // Another time, so that the thumbnail is not one the core has.
      const now = new Date();
      await utimes(diskPath(context.roots.a, FIXTURES.tiny), now, now);
      await makeThumbnails(context, [vfsPath(context.roots.a, FIXTURES.tiny)], 1);
    },
  },
];

/** A white PNG of one pixel. */
function tinyPng(): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const frame = Buffer.alloc(8);
    frame.writeUInt32BE(data.length, 0);
    frame.writeUInt32BE(crc32(body), 4);
    return Buffer.concat([frame.subarray(0, 4), body, frame.subarray(4)]);
  };
  const header = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from([0, 255, 255, 255]))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const prepare = (context: BenchContext) => writeFile(diskPath(context.roots.a, FIXTURES.tiny), tinyPng());
const cleanup = (context: BenchContext) => removePath(diskPath(context.roots.a, FIXTURES.tiny));

/** Ends the process of each plugin that has one: one that is not built has none and cannot be enabled. */
async function endAll(context: BenchContext): Promise<void> {
  for (const { id } of PLUGINS)
    if ((await missingPlugin(context, id)) === undefined) await endPluginProcess(context, id);
}

async function timed(work: () => Promise<void>): Promise<number> {
  const started = performance.now();
  await work();
  return performance.now() - started;
}

/**
 * From a request to its answer when the plugin's process has to start: without compiled plugins on disk and
 * with them. The memory after it is that of the core with this one plugin at rest.
 */
const pluginStart = ({ id, wake }: ServerPlugin): Scenario => ({
  id: `plugin-start-${id}`,
  title: `Start of the ${id} plugin to its first answer`,
  mustSee: "plugin-host",
  units: { firstMs: "ms", laterMs: "ms" },
  parameters: () => ({ plugin: id }),
  unsupported: (context) => missingPlugin(context, id),
  prepare,
  async before(context) {
    await endAll(context);
    if (context.compiledPlugins === undefined) return;
    await removePath(context.compiledPlugins);
    await mkdir(context.compiledPlugins, { recursive: true });
  },
  async run(context) {
    const firstMs = await timed(() => wake(context));
    await endPluginProcess(context, id);
    return { firstMs, laterMs: await timed(() => wake(context)) };
  },
  cleanup,
});

/** All plugins with server code at rest: the memory after it is the figure. */
const allAtRest: Scenario = {
  id: "plugins-at-rest",
  title: "Every plugin with server code started once",
  mustSee: "plugin-host",
  units: { ms: "ms" },
  parameters: () => ({ plugins: PLUGINS.length }),
  async unsupported(context) {
    for (const { id } of PLUGINS) {
      const missing = await missingPlugin(context, id);
      if (missing !== undefined) return missing;
    }
    return undefined;
  },
  prepare,
  before: endAll,
  run: async (context) => ({
    ms: await timed(async () => {
      for (const { wake } of PLUGINS) await wake(context);
    }),
  }),
  cleanup,
};

export const pluginProcessScenarios: readonly Scenario[] = [...PLUGINS.map(pluginStart), allAtRest];
