import type { VfsPathDto } from "@fdash-app/contracts";
import type { Row } from "../listing/listing-view.ts";

/**
 * A file a viewer is asked for: where it is, its name, and its revision when known (the content
 * probe's answer is cached per revision, ADR-0034).
 */
export interface ViewedFile {
  readonly path: VfsPathDto;
  readonly name: string;
  readonly size?: number | undefined;
  readonly mtimeMs?: number | undefined;
}

/** A row as the file a viewer is asked for. */
export function viewedFile(row: Row): ViewedFile {
  return { path: row.path, name: row.displayName, size: row.size, mtimeMs: row.mtimeMs };
}

/** The app's viewer host as commands reach it (brief 8.7). */
export interface ViewerControls {
  /**
   * How many viewers open the file (`viewersFor`) by what is known of its type now (its name, or
   * a probe's answer already at hand); 0 hides View and Open with.
   */
  count(file: ViewedFile): number;
  /** Whether a viewer besides this one opens the file ("Open with another viewer"). */
  hasOther(file: ViewedFile, viewerId: string): boolean;
  /**
   * Opens the file in its default viewer (F3), its type decided by its content first (the probe,
   * ADR-0034); when no viewer opens that type, asks as "Open with…" does.
   */
  view(file: ViewedFile): void;
  /**
   * Asks how to open the file ("Open with…"): every viewer that opens it, by its content first,
   * and Download, also when no viewer does (owner decision 2026-12-22). With `tabId` the choice
   * replaces the viewer in that tab, else it opens a tab.
   */
  chooseViewer(file: ViewedFile, tabId?: string): void;
  /** The viewer over the whole window; absent where that is not offered (the single layout). */
  readonly fullWindow?: { readonly on: boolean; readonly set: (on: boolean) => void };
}
