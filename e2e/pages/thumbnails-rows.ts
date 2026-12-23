import { expect } from "@playwright/test";
import type { FileRows } from "./file-rows.ts";
import type { SettingsDialog } from "./settings-dialog.ts";

/**
 * List thumbnails (the feature module `thumbnails`, ADR-0034): rows `shown` show their thumbnail,
 * loaded, in place of the type icon; rows `icons` show their type icon and no thumbnail.
 */
export async function expectThumbnails(
  rows: FileRows,
  shown: readonly string[],
  icons: readonly string[],
): Promise<void> {
  for (const name of shown) {
    await expect(rows.row(name).getByTestId("row-thumbnail")).toHaveAttribute("data-state", "loaded");
    await expect(rows.row(name).getByTestId("file-type-icon")).toHaveCount(0);
  }
  for (const name of icons) {
    await expect(rows.row(name).getByTestId("file-type-icon")).toBeVisible();
    await expect(rows.row(name).getByTestId("row-thumbnail")).toHaveCount(0);
  }
}

/** The module's device setting "Thumbnails in the list", in the open settings dialog. */
export async function setThumbnails(settings: SettingsDialog, on: boolean): Promise<void> {
  await settings.dialog.getByRole("checkbox", { name: "Thumbnails in the list" }).setChecked(on);
}
