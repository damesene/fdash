import {
  type Entry,
  type MountedFolder,
  type PathSegment,
  pluginError,
  type VfsSource,
} from "@fdash-app/plugin-sdk/server";
import { readZipIndex } from "./zip/central-directory.ts";
import { readEntry } from "./zip/entry-reader.ts";
import { ZipFormatError } from "./zip/errors.ts";
import { ZipTree, type ZipTreeNode } from "./zip/tree.ts";

/**
 * A zip archive opened as a read-only folder (the `zip` VFS provider). Only the central directory
 * is read when it opens; a file's bytes are inflated as a stream from ranged reads of the archive
 * when fdash reads it, so no archive is ever held in memory.
 */
export async function openZipFolder(source: VfsSource): Promise<MountedFolder> {
  const tree = new ZipTree(
    await zipCall(() => readZipIndex((offset, length) => source.read(offset, length), source.size)),
  );
  const node = (path: readonly PathSegment[]): ZipTreeNode => {
    const found = tree.node(path);
    if (found === undefined) throw pluginError("notFound", "No such entry in the archive");
    return found;
  };
  return {
    stat: (path) => toEntry(node(path), path.at(-1) ?? source.name, tree),
    list(path) {
      const children = tree.children(path);
      if (children === undefined) throw pluginError("notFound", "No such folder in the archive");
      return children.map((child) => toEntry(child, child.name, tree, path));
    },
    read(path, range) {
      const found = node(path);
      if (found.kind !== "file") throw pluginError("invalidInput", "A folder has no content");
      return zipErrors(readEntry((offset, length) => source.read(offset, length), found.entry, range));
    },
  };
}

function toEntry(
  node: ZipTreeNode,
  name: PathSegment,
  tree: ZipTree,
  parent?: readonly PathSegment[],
): Entry {
  if (node.kind === "file") {
    return {
      name,
      kind: "file",
      size: node.entry.uncompressedSize,
      mtimeMs: node.entry.mtimeMs,
    };
  }
  const children = parent === undefined ? undefined : tree.children([...parent, name]);
  return {
    name,
    kind: "directory",
    ...(node.mtimeMs === undefined ? {} : { mtimeMs: node.mtimeMs }),
    ...(children === undefined ? {} : { childCount: children.length }),
  };
}

/** A broken archive is the user's input, not a plugin bug: it fails with its message. */
export async function zipCall<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw error instanceof ZipFormatError ? pluginError("invalidInput", error.message) : error;
  }
}

export async function* zipErrors(data: AsyncIterable<Uint8Array>): AsyncIterable<Uint8Array> {
  try {
    yield* data;
  } catch (error) {
    throw error instanceof ZipFormatError ? pluginError("invalidInput", error.message) : error;
  }
}
