/**
 * What dragging needs from the browser (owner decision 2026-12-20): hit tests at the pointer,
 * Shift, Ctrl and Escape during a drag, and files dragged in from the computer. Implemented in
 * `infrastructure/browser-drag-environment.ts`; the app passes it in like the other ports.
 */

/** A file dragged in from the computer, with the folders between the drop and the file. */
interface DroppedFile {
  /** Folder names from the dropped folder down to the file's folder; empty for a file dropped alone. */
  readonly folders: readonly string[];
  readonly file: File;
}

/** What was dropped from the computer, folders read through. */
export interface DroppedItems {
  readonly files: readonly DroppedFile[];
  /**
   * Every dropped folder and every folder inside one, as names from the dropped folder down; an
   * empty folder is here too, so it is created.
   */
  readonly folders: readonly (readonly string[])[];
  /** Files and folders that could not be read (paths from the drop down, `/` between): skipped. */
  readonly unreadable: readonly string[];
}

/** Keys that change a drag while it runs. */
export interface DragKeyListener {
  /** Shift went down or up: move or copy (a drag of files). */
  readonly shift: (down: boolean) => void;
  /** Ctrl went down or up: copy or move (a drag of a tab). */
  readonly ctrl: (down: boolean) => void;
  /** Escape: the drag is cancelled (the key goes no further). */
  readonly escape: () => void;
}

/** A drag of files from the computer over the app. */
export interface FileDragListener {
  /** Files are dragged over the point; answer whether a drop there is allowed (the cursor shows it). */
  readonly over: (x: number, y: number) => boolean;
  /** The drag left the app or ended without a drop. */
  readonly leave: () => void;
  /**
   * Files were dropped at the point; the folders are read while the promise runs. It never
   * rejects: what cannot be read is named in `unreadable`.
   */
  readonly drop: (x: number, y: number, items: Promise<DroppedItems>) => void;
}

export interface DragEnvironment {
  /** The element at a point of the viewport (the drag image takes no pointer events). */
  elementAt(x: number, y: number): Element | null;
  /** Listens to Shift, Ctrl and Escape until the returned function is called. */
  watchKeys(listener: DragKeyListener): () => void;
  /** Listens to drags of files from the computer over the page until the returned function is called. */
  watchFileDrags(listener: FileDragListener): () => void;
}
