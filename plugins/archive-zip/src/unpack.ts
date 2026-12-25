import {
  type OperationContext,
  type OperationHandler,
  type PathSegment,
  pluginError,
  type VfsPath,
} from "@fdash-app/plugin-sdk/server";
import { rangedReader } from "./archive-reader.ts";
import { readZipIndex } from "./zip/central-directory.ts";
import { METHOD_DEFLATE, METHOD_STORED, readEntry } from "./zip/entry-reader.ts";
import { ZipTree } from "./zip/tree.ts";
import { zipCall, zipErrors } from "./zip-folder.ts";

/**
 * The `unpack` operation: every entry of the archive (its single input) below the directory
 * output, folders first, each file streamed from the archive through fdash into its partial file.
 * Unsafe names (`..`, absolute paths) are skipped with a warning; an archive that is encrypted or
 * compressed in an unknown way is refused before anything is written.
 */
export const unpack: OperationHandler = async (_input, ctx) => {
  const [archive] = ctx.request.inputs;
  const [output] = ctx.request.outputs;
  if (archive === undefined || output === undefined) {
    throw pluginError("invalidInput", "Unpacking needs one archive and one folder");
  }
  const read = rangedReader(ctx.files, archive);
  const size = (await ctx.files.stat(archive)).size ?? 0;
  const index = await zipCall(() => readZipIndex(read, size));
  const tree = new ZipTree(index);
  if (index.entries.some((entry) => entry.encrypted && !entry.isDirectory)) {
    throw pluginError("unsupported", "Encrypted zip archives are not supported");
  }
  const files = countFiles(tree, []);
  if (tree.skipped > 0) {
    ctx.log.write("warn", `Skipped ${tree.skipped} entries with unsafe or conflicting names`);
  }
  ctx.progress({
    phase: "working",
    itemsTotal: files.items,
    bytesTotal: files.bytes,
    itemsDone: 0,
    bytesDone: 0,
  });
  await unpackFolder(ctx, tree, [], output, read);
};

async function unpackFolder(
  ctx: OperationContext,
  tree: ZipTree,
  inside: readonly PathSegment[],
  output: VfsPath,
  read: ReturnType<typeof rangedReader>,
): Promise<void> {
  for (const child of tree.children(inside) ?? []) {
    if (ctx.signal.aborted) throw pluginError("cancelled", "Cancelled");
    const segments = [...inside, child.name];
    const target: VfsPath = { ...output, segments: [...output.segments, ...segments] };
    if (child.kind === "directory") {
      await ctx.outputs.mkdir(target);
      await unpackFolder(ctx, tree, segments, output, read);
    } else {
      await ctx.outputs.write(target, zipErrors(readEntry(read, child.entry)), child.entry.mtimeMs);
    }
  }
}

function countFiles(tree: ZipTree, inside: readonly PathSegment[]): { items: number; bytes: number } {
  let items = 0;
  let bytes = 0;
  for (const child of tree.children(inside) ?? []) {
    if (child.kind === "directory") {
      const below = countFiles(tree, [...inside, child.name]);
      items += below.items;
      bytes += below.bytes;
    } else {
      const { method } = child.entry;
      if (method !== METHOD_STORED && method !== METHOD_DEFLATE)
        throw pluginError("unsupported", `Compression method ${method} is not supported`);
      items += 1;
      bytes += child.entry.uncompressedSize;
    }
  }
  return { items, bytes };
}
