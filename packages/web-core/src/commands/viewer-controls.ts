import type { VfsPathDto } from "@fdash-app/contracts";
import type { Row } from "../listing/listing-view.ts";

/** The app's viewer host as commands reach it (brief 8.7). */
export interface ViewerControls {
  /** How many viewers open the file (`viewersFor`); 0 hides View and Open with. */
  count(row: Row): number;
  /** Opens the file in its default viewer (F3). */
  view(path: VfsPathDto, name: string): void;
  /**
   * Asks how to open the file ("Open with…"): every viewer that opens it and Download, also when
   * no viewer does (owner decision 2026-12-22).
   */
  chooseViewer(path: VfsPathDto, name: string): void;
  /** The file an open viewer shows and how many viewers open it; `null` while none is open. */
  shown(): { readonly path: VfsPathDto; readonly name: string; readonly count: number } | null;
  /** Closes the open viewer. */
  close(): void;
}
