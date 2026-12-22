import { type APIRequestContext, expect, type Locator, type Page } from "@playwright/test";
import { type BookmarkHotlist, panelHotlist, singleHotlist } from "./bookmarks-hotlist.ts";
import type { FdashApp } from "./fdash-app.ts";
import type { PlacesList } from "./menus.ts";

/**
 * The bookmarks section of the places view (the bookmarks module): each bookmark with Move up,
 * Move down and Remove on its row (owner decision 2026-12-21).
 */
export class BookmarkRows {
  readonly places: PlacesList;

  constructor(places: PlacesList) {
    this.places = places;
  }

  /** The buttons on the row of the bookmark `name` that can be pressed (Move up, Move down, Remove). */
  buttons(name: string): Locator {
    return this.places.group("Bookmarks").getByRole("button", {
      name: new RegExp(`^(Move ${escapeRegExp(name)} (up|down)|Remove ${escapeRegExp(name)})$`),
      disabled: false,
    });
  }

  /** Presses a button of the bookmark `name`'s row. */
  async action(name: string, action: "Move up" | "Move down" | "Remove"): Promise<void> {
    await this.places.press(this.#button(name, action));
  }

  /** Whether a button of the bookmark `name`'s row can be pressed. */
  async expectAction(name: string, action: "Move up" | "Move down", enabled: boolean): Promise<void> {
    const button = this.#button(name, action);
    await (enabled ? expect(button).toBeEnabled() : expect(button).toBeDisabled());
  }

  #button(name: string, action: "Move up" | "Move down" | "Remove"): Locator {
    const label =
      action === "Remove" ? `Remove ${name}` : `Move ${name} ${action === "Move up" ? "up" : "down"}`;
    return this.places.group("Bookmarks").getByRole("button", { name: label, exact: true });
  }
}

/** The hotlist of the shown path row: the left panel's on the desktop, the shown tab's on a phone. */
async function shownHotlist(page: Page, app: FdashApp): Promise<BookmarkHotlist> {
  return (await app.isSingle()) ? singleHotlist(page, app.single) : panelHotlist(page, app.left);
}

/**
 * "Manage bookmarks…" of the shown path row's hotlist: the places view, a dialog in the dual layout,
 * on a phone the full-screen first page of the pager, never a dialog (owner decision 2026-12-21).
 */
export async function manageBookmarks(page: Page, app: FdashApp): Promise<BookmarkRows> {
  const hotlist = await shownHotlist(page, app);
  await hotlist.open();
  await hotlist.choose("Manage bookmarks…");
  return new BookmarkRows(await app.expectPlaces());
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Removes the bookmarks of earlier tests through the API (the store's `bookmarks` document). */
export async function clearBookmarks(request: APIRequestContext): Promise<void> {
  const current = await request.get("/api/v1/me/data/bookmarks");
  const saved = await request.put("/api/v1/me/data/bookmarks", {
    headers: { "x-fdash": "1", "if-match": current.headers().etag ?? "" },
    data: { value: [] },
  });
  if (saved.status() !== 200) throw new Error(`Bookmarks not cleared: ${saved.status()}`);
}
