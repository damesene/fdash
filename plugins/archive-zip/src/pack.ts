import {
  type Entry,
  type OperationContext,
  type OperationHandler,
  type PathSegment,
  pluginError,
  type VfsPath,
} from "@fdash-app/plugin-sdk/server";
import { ByteChannel } from "./byte-channel.ts";
import { isPrecompressed } from "./zip/precompressed.ts";
import { ZipWriter } from "./zip/writer.ts";

interface Item {
  readonly path: VfsPath;
  /** Names inside the archive. */
  readonly segments: readonly PathSegment[];
  readonly entry: Entry;
}

/**
 * The `pack` operation: the inputs (files and folders, with everything below them) into one new
 * zip archive, the file output. The archive is written as a stream while the inputs are read, so
 * neither is held in memory; names keep their exact bytes (UTF-8 flag, raw bytes for names that
 * are not UTF-8). Files of already compressed formats are stored, the rest deflated.
 */
export const pack: OperationHandler = async (_input, ctx) => {
  const [output] = ctx.request.outputs;
  if (output === undefined || ctx.request.inputs.length === 0) {
    throw pluginError("invalidInput", "Packing needs files and one archive to write");
  }
  const items: Item[] = [];
  for (const input of ctx.request.inputs) {
    const name = input.segments.at(-1);
    if (name === undefined) throw pluginError("invalidInput", "A root cannot be packed");
    await collect(ctx, input, [name], items);
  }
  const bytesTotal = items.reduce(
    (sum, item) => sum + (item.entry.kind === "file" ? (item.entry.size ?? 0) : 0),
    0,
  );
  ctx.progress({ phase: "working", itemsTotal: items.length, bytesTotal, itemsDone: 0, bytesDone: 0 });
  const channel = new ByteChannel();
  const written = ctx.outputs.write(output, channel);
  try {
    const writer = new ZipWriter((chunk) => channel.push(chunk));
    for (const item of items) {
      if (ctx.signal.aborted) throw pluginError("cancelled", "Cancelled");
      const mtime = item.entry.mtimeMs ?? Date.now();
      if (item.entry.kind === "directory") {
        await writer.addDirectory(item.segments, mtime);
      } else {
        const name = item.segments.at(-1);
        await writer.addFile(item.segments, mtime, item.entry.size ?? 0, ctx.files.read(item.path), {
          store: name !== undefined && isPrecompressed(name),
        });
      }
    }
    await writer.finish();
    channel.close();
  } catch (error) {
    channel.fail(error);
    await written.catch(() => undefined);
    throw error;
  }
  await written;
};

/** The input and everything below it, folders before their content. Links and devices are skipped. */
async function collect(
  ctx: OperationContext,
  path: VfsPath,
  segments: readonly PathSegment[],
  items: Item[],
): Promise<void> {
  const entry = await ctx.files.stat(path);
  if (entry.kind === "file") {
    items.push({ path, segments, entry });
    return;
  }
  if (entry.kind !== "directory") {
    ctx.log.write("warn", "Skipped an item that is not a file or folder");
    return;
  }
  items.push({ path, segments, entry });
  for await (const child of ctx.files.list(path)) {
    await collect(
      ctx,
      { ...path, segments: [...path.segments, child.name] },
      [...segments, child.name],
      items,
    );
  }
}
