import type { Row } from "../listing/listing-view.ts";
import type { BrowseContext } from "./browse-context.ts";
import { viewedFile } from "./viewer-controls.ts";

/**
 * Tap or Enter on a file (owner decision 2026-12-22): a file a VFS provider opens (an archive) is
 * mounted and its root shown; any other file opens in its default viewer, and a file no viewer
 * opens gets "Open with…", which offers Download. Tap or Enter never downloads silently.
 */
export async function openFile(context: BrowseContext, row: Row): Promise<void> {
  if (await context.mountFile(row.path)) return;
  const { viewers } = context;
  if (viewers === undefined) return;
  if (viewers.count(viewedFile(row)) > 0) viewers.view(viewedFile(row));
  else viewers.chooseViewer(viewedFile(row));
}
