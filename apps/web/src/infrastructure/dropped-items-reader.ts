import type { DroppedItems } from "../features/drag/drag-environment.ts";

/**
 * The files and folders dropped from the computer, folders read recursively (`webkitGetAsEntry`);
 * plain files without it. Folders are listed too, so an empty one is created. Reading never fails
 * as a whole: a file or folder the browser cannot read (no permission, gone meanwhile) is skipped
 * and named in `unreadable`, the rest is read.
 */
export async function readDropped(transfer: DataTransfer): Promise<DroppedItems> {
  const files = [...transfer.files];
  try {
    const entries = [...transfer.items]
      .filter((item) => item.kind === "file")
      .map((item) => item.webkitGetAsEntry?.() ?? null);
    const found = entries.filter((entry) => entry !== null);
    if (found.length === 0 || found.length < entries.length) {
      return { files: files.map((file) => ({ folders: [], file })), folders: [], unreadable: [] };
    }
    return merge(await Promise.all(found.map((entry) => read(entry, []))));
  } catch {
    // The browser refused the drop's items themselves: nothing of it can be read.
    return { ...NOTHING, unreadable: files.map((file) => file.name) };
  }
}

const NOTHING: DroppedItems = { files: [], folders: [], unreadable: [] };

const merge = (parts: readonly DroppedItems[]): DroppedItems => ({
  files: parts.flatMap((part) => part.files),
  folders: parts.flatMap((part) => part.folders),
  unreadable: parts.flatMap((part) => part.unreadable),
});

/** An entry read through; an entry that cannot be read is named in `unreadable` instead. */
function read(entry: FileSystemEntry, folders: readonly string[]): Promise<DroppedItems> {
  const path = [...folders, entry.name];
  return readEntry(entry, folders, path).catch(() => ({ ...NOTHING, unreadable: [path.join("/")] }));
}

async function readEntry(
  entry: FileSystemEntry,
  folders: readonly string[],
  path: readonly string[],
): Promise<DroppedItems> {
  if (isFile(entry)) {
    const file = await new Promise<File>((resolve, reject) => entry.file(resolve, reject));
    return { ...NOTHING, files: [{ folders, file }] };
  }
  if (!isDirectory(entry)) return NOTHING;
  const { children, complete } = await readAll(entry.createReader());
  const parts = await Promise.all(children.map((child) => read(child, path)));
  // A folder whose listing failed is still created, with what could be read of it.
  const own = { files: [], folders: [path], unreadable: complete ? [] : [path.join("/")] };
  return merge([own, ...parts]);
}

/**
 * Every entry of a folder: a reader returns them in batches until an empty one. `complete` is
 * `false` when a batch could not be read; the entries before it are kept.
 */
async function readAll(
  reader: FileSystemDirectoryReader,
): Promise<{ readonly children: FileSystemEntry[]; readonly complete: boolean }> {
  const children: FileSystemEntry[] = [];
  for (;;) {
    const batch = await settle(
      new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject)),
    );
    if (batch === undefined) return { children, complete: false };
    if (batch.length === 0) return { children, complete: true };
    children.push(...batch);
  }
}

/** The value of a browser callback, `undefined` when it reported an error or threw. */
async function settle<T>(promise: Promise<T>): Promise<T | undefined> {
  try {
    return await promise;
  } catch {
    return undefined;
  }
}

const isFile = (entry: FileSystemEntry): entry is FileSystemFileEntry => entry.isFile;
const isDirectory = (entry: FileSystemEntry): entry is FileSystemDirectoryEntry => entry.isDirectory;
