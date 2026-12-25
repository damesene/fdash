import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { formatPathText, type VfsPathDto } from "@fdash-app/contracts";
import { listingAnswer } from "../answers.ts";
import { expectSameFolder } from "../disk-checks.ts";
import { removePath } from "../fixtures.ts";
import { endPluginProcess, missingPlugin, pluginCommand, runPluginPlan, runToEnd } from "../plugin-calls.ts";
import { type BenchContext, diskPath, FIXTURES, type Scenario, vfsPath } from "../scenario.ts";
import { mibPerSecond } from "../stats.ts";
import { filesOf, writeZip } from "../zip-fixture.ts";

const PLUGIN = "archive-zip";
const PACK = "archive-zip.pack";
const UNPACK = "archive-zip.unpack-to-folder";

const onDisk = (context: BenchContext, name: string) => diskPath(context.roots.a, name);
const packedBytes = ({ sizes }: BenchContext) => sizes.packFiles * sizes.packFileBytes;

/** Files as text of random digits: they compress to about half, as documents do, where random bytes would not at all. */
async function writeSource(context: BenchContext): Promise<void> {
  const dir = onDisk(context, FIXTURES.packSource);
  const { packFiles, packFileBytes } = context.sizes;
  if ((await readdir(dir).catch(() => [])).length === packFiles) return;
  await mkdir(dir, { recursive: true });
  const digits = Buffer.from(context.pattern.toString("hex"), "latin1");
  for (let index = 0; index < packFiles; index += 1) {
    const at = (index * 4099) % (digits.length - packFileBytes);
    await writeFile(join(dir, `file-${index}.txt`), digits.subarray(at, at + packFileBytes));
  }
}

const common = {
  units: { ms: "ms", mibPerSecond: "MiB/s" },
  heavy: true,
  mustSee: "plugin-sandbox",
  unsupported: (context: BenchContext) => missingPlugin(context, PLUGIN),
  parameters: (sizes: BenchContext["sizes"]) => ({ files: sizes.packFiles, fileBytes: sizes.packFileBytes }),
} as const;

/**
 * An archive of its own for every repetition: the core keeps the last one open as a folder, and closes it with an error
 * when another file stands under its name.
 */
const packedZip = (index: number) => `${index}-${FIXTURES.packedZip}`;

/** All that a folder in an archive holds, as the plugin lists it: page by page, as the web client loads it. */
async function listInside(context: BenchContext, archive: string, folder: string) {
  const inside: VfsPathDto = {
    rootId: context.roots.a.id,
    mount: { source: vfsPath(context.roots.a, archive), providerId: `${PLUGIN}.zip` },
    segments: [folder],
  };
  const query = { path: formatPathText(inside) };
  let all = await context.api.timedCall("listDirectory", { query });
  while (!all.value.complete && all.value.cursor !== undefined) {
    const { cursor } = all.value;
    const page = await context.api.timedCall("listDirectory", { query: { ...query, cursor } });
    const entries = [...all.value.entries, ...page.value.entries];
    const [ms, bytes] = [all.ms + page.ms, all.bytes + page.bytes];
    all = { ...all, value: { ...page.value, entries }, ms, bytes };
  }
  return all;
}

export const archiveScenarios: readonly Scenario[] = [
  {
    id: "zip-list",
    title: "Listing of a ZIP archive with 50,000 entries",
    units: { firstMs: "ms", laterMs: "ms", bytes: "B" },
    unsupported: common.unsupported,
    parameters: (sizes) => ({ entries: sizes.zipEntries }),
    prepare: (context) =>
      writeZip(
        onDisk(context, FIXTURES.listedZip),
        Array.from({ length: context.sizes.zipEntries }, (_, index) => ({
          name: `folder/file-${index}.txt`,
          read: async () => Buffer.alloc(0),
        })),
      ),
    before: (context) => endPluginProcess(context, PLUGIN),
    async run(context) {
      const list = () => listInside(context, FIXTURES.listedZip, "folder");
      const first = await list();
      const later = await list();
      if (first.value.entries.length !== context.sizes.zipEntries)
        throw new Error(`expected ${context.sizes.zipEntries} entries, got ${first.value.entries.length}`);
      context.answer([listingAnswer(first), listingAnswer(later)]);
      return { firstMs: first.ms, laterMs: later.ms, bytes: first.bytes };
    },
    cleanup: (context) => removePath(onDisk(context, FIXTURES.listedZip)),
  },
  {
    ...common,
    id: "zip-pack",
    title: "Packing a folder of 5,000 files of 64 KiB into a ZIP archive",
    prepare: writeSource,
    async run(context, index) {
      const started = performance.now();
      const form = await pluginCommand(context, PLUGIN, PACK, [
        vfsPath(context.roots.a, FIXTURES.packSource),
      ]);
      if (form.type !== "form") throw new Error(`${PACK} answered '${form.type}', not a form`);
      const answered = await context.api.call("submitPluginForm", {
        params: { id: PLUGIN, formId: form.form.id },
        body: { values: { name: packedZip(index) } },
      });
      if (answered.type !== "plan") throw new Error(`${PACK} answered '${answered.type}', not a plan`);
      await runToEnd(context, answered.plan.id);
      const ms = performance.now() - started;
      return { ms, mibPerSecond: mibPerSecond(packedBytes(context), ms) };
    },
    async check(context, index) {
      const { value } = await listInside(context, packedZip(index), FIXTURES.packSource);
      const whole = value.entries.filter(({ size }) => size === context.sizes.packFileBytes).length;
      if (whole !== context.sizes.packFiles)
        throw new Error(`the archive holds ${whole} whole files, expected ${context.sizes.packFiles}`);
    },
    after: (context, index) => removePath(onDisk(context, packedZip(index))),
  },
  {
    ...common,
    id: "zip-unpack",
    title: "Unpacking a ZIP archive of 5,000 files of 64 KiB",
    async prepare(context) {
      await writeSource(context);
      await writeZip(
        onDisk(context, FIXTURES.packedZip),
        await filesOf(onDisk(context, FIXTURES.packSource)),
      );
    },
    before: (context) => removePath(onDisk(context, FIXTURES.unpacked)),
    async run(context) {
      const started = performance.now();
      await runPluginPlan(context, PLUGIN, UNPACK, [vfsPath(context.roots.a, FIXTURES.packedZip)]);
      const ms = performance.now() - started;
      return { ms, mibPerSecond: mibPerSecond(packedBytes(context), ms) };
    },
    check: (context) =>
      expectSameFolder(onDisk(context, FIXTURES.packSource), onDisk(context, FIXTURES.unpacked)),
    async cleanup(context) {
      for (const name of [FIXTURES.unpacked, FIXTURES.packedZip, FIXTURES.packSource])
        await removePath(onDisk(context, name));
    },
  },
];
