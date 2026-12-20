import type {
  DragEnvironment,
  DragKeyListener,
  DroppedItems,
  FileDragListener,
} from "../features/drag/drag-environment.ts";

/** Dragging in the browser: `elementFromPoint`, key events and the HTML drag and drop events. */
export const browserDragEnvironment: DragEnvironment = {
  elementAt: (x, y) => document.elementFromPoint(x, y),
  watchKeys,
  watchFileDrags,
};

function watchKeys(listener: DragKeyListener): () => void {
  const key = (down: boolean) => (event: KeyboardEvent) => {
    if (event.key === "Shift") listener.shift(down);
    if (down && event.key === "Escape") {
      // The drag takes Escape: it must not also clear the selection or close something.
      event.preventDefault();
      event.stopPropagation();
      listener.escape();
    }
  };
  const down = key(true);
  const up = key(false);
  const pointer = (event: PointerEvent) => listener.shift(event.shiftKey);
  window.addEventListener("keydown", down, true);
  window.addEventListener("keyup", up, true);
  window.addEventListener("pointermove", pointer, true);
  return () => {
    window.removeEventListener("keydown", down, true);
    window.removeEventListener("keyup", up, true);
    window.removeEventListener("pointermove", pointer, true);
  };
}

const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") === true;

function watchFileDrags(listener: FileDragListener): () => void {
  const element = document.documentElement;
  const over = (event: DragEvent) => {
    if (!carriesFiles(event) || event.dataTransfer === null) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = listener.over(event.clientX, event.clientY) ? "copy" : "none";
  };
  const leave = (event: DragEvent) => {
    // Leaving a child for another child of the element is no leave.
    if (event.relatedTarget instanceof Node && element.contains(event.relatedTarget)) return;
    listener.leave();
  };
  const drop = (event: DragEvent) => {
    if (!carriesFiles(event) || event.dataTransfer === null) return;
    event.preventDefault();
    // The items are only readable during the event: take their entries now, read them later.
    listener.drop(event.clientX, event.clientY, readDropped(event.dataTransfer));
  };
  element.addEventListener("dragenter", over);
  element.addEventListener("dragover", over);
  element.addEventListener("dragleave", leave);
  element.addEventListener("drop", drop);
  return () => {
    element.removeEventListener("dragenter", over);
    element.removeEventListener("dragover", over);
    element.removeEventListener("dragleave", leave);
    element.removeEventListener("drop", drop);
  };
}

/**
 * The dropped files and folders, folders read recursively (`webkitGetAsEntry`); plain files without
 * it. Folders are listed too, so an empty one is created.
 */
function readDropped(transfer: DataTransfer): Promise<DroppedItems> {
  const entries = [...transfer.items]
    .filter((item) => item.kind === "file")
    .map((item) => item.webkitGetAsEntry?.() ?? null);
  if (entries.length === 0 || entries.some((entry) => entry === null)) {
    return Promise.resolve({
      files: [...transfer.files].map((file) => ({ folders: [], file })),
      folders: [],
    });
  }
  return Promise.all(
    entries.map((entry) => (entry === null ? Promise.resolve(NOTHING) : readEntry(entry, []))),
  ).then(merge);
}

const NOTHING: DroppedItems = { files: [], folders: [] };

const merge = (parts: readonly DroppedItems[]): DroppedItems => ({
  files: parts.flatMap((part) => part.files),
  folders: parts.flatMap((part) => part.folders),
});

async function readEntry(entry: FileSystemEntry, folders: readonly string[]): Promise<DroppedItems> {
  if (isFile(entry)) {
    const file = await new Promise<File>((resolve, reject) => entry.file(resolve, reject));
    return { files: [{ folders, file }], folders: [] };
  }
  if (!isDirectory(entry)) return NOTHING;
  const children = await readAll(entry.createReader());
  const inside = [...folders, entry.name];
  const parts = await Promise.all(children.map((child) => readEntry(child, inside)));
  return merge([{ files: [], folders: [inside] }, ...parts]);
}

/** Every entry of a folder: a reader returns them in batches until an empty one. */
async function readAll(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  const all: FileSystemEntry[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    if (batch.length === 0) return all;
    all.push(...batch);
  }
}

const isFile = (entry: FileSystemEntry): entry is FileSystemFileEntry => entry.isFile;
const isDirectory = (entry: FileSystemEntry): entry is FileSystemDirectoryEntry => entry.isDirectory;
