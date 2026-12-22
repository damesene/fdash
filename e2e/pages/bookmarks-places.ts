import { type APIRequestContext, expect, type Locator, type Page } from "@playwright/test";
import { type BookmarkHotlist, panelHotlist, singleHotlist } from "./bookmarks-hotlist.ts";
import type { FdashApp } from "./fdash-app.ts";
import type { PlacesList } from "./menus.ts";
import type { Touch } from "./touch.ts";

/**
 * The bookmarks section of the places view (the bookmarks module): each bookmark with a handle
 * before it that reorders the list by dragging or with the keyboard (owner decision 2026-12-22)
 * and Remove after it. On a phone the drag is a finger's (`touch`), else the mouse's.
 */
export class BookmarkRows {
  readonly places: PlacesList;
  readonly #touch: Touch | undefined;

  constructor(places: PlacesList, touch?: Touch) {
    this.places = places;
    this.#touch = touch;
  }

  /** The controls on the row of the bookmark `name` (its handle and Remove). */
  buttons(name: string): Locator {
    return this.places.group("Bookmarks").getByRole("button", {
      name: new RegExp(`^(Move|Remove) ${escapeRegExp(name)}$`),
    });
  }

  /** The handle that moves the bookmark `name`. */
  handle(name: string): Locator {
    return this.places.group("Bookmarks").getByRole("button", { name: `Move ${name}`, exact: true });
  }

  async remove(name: string): Promise<void> {
    await this.places.press(
      this.places.group("Bookmarks").getByRole("button", { name: `Remove ${name}`, exact: true }),
    );
  }

  /** Drags the bookmark `name` by its handle onto the row of `onto` (it takes that row's place). */
  async drag(name: string, onto: string): Promise<void> {
    const handle = this.handle(name);
    const target = this.handle(onto);
    await handle.scrollIntoViewIfNeeded();
    const from = await centre(handle);
    const to = await centre(target);
    // Past the target row's middle, so it gives way whichever direction the drag goes.
    const end = { x: from.x, y: to.y + (to.y > from.y ? 6 : -6) };
    if (this.#touch !== undefined) {
      await this.#touch.press(from);
      await this.#touch.moveTo(from, end, 400, 16);
      await this.#touch.release(end);
      return;
    }
    const mouse = handle.page().mouse;
    await mouse.move(from.x, from.y);
    await mouse.down();
    await mouse.move(end.x, end.y, { steps: 16 });
    await mouse.up();
  }

  /**
   * Moves the bookmark `name` with the keyboard: Space picks it up, `key` `times`, Space drops it.
   * Each key waits for what a screen reader hears after the one before (the list takes the next
   * key only once it measured the move).
   */
  async moveWithKeys(name: string, key: "ArrowUp" | "ArrowDown", times: number): Promise<void> {
    const handle = this.handle(name);
    await handle.focus();
    const keyboard = handle.page().keyboard;
    await keyboard.press("Space");
    await this.expectHeard({ part: `Picked up ${name}` });
    await this.#sensorListening();
    const picked = /position (\d+) of (\d+)/.exec(await this.heard());
    const count = Number(picked?.[2] ?? 0);
    let position = Number(picked?.[1] ?? 0);
    for (let step = 0; step < times; step += 1) {
      await keyboard.press(key);
      position = Math.max(1, Math.min(count, position + (key === "ArrowUp" ? -1 : 1)));
      await this.expectHeard(`${name} moved to position ${position} of ${count}.`);
    }
    await keyboard.press("Space");
  }

  /** Picks the bookmark `name` up with Space, moves it with `key` and cancels with Escape. */
  async cancelMove(name: string, key: "ArrowUp" | "ArrowDown"): Promise<void> {
    const handle = this.handle(name);
    await handle.focus();
    const keyboard = handle.page().keyboard;
    await keyboard.press("Space");
    await this.expectHeard({ part: `Picked up ${name}` });
    await this.#sensorListening();
    await keyboard.press(key);
    await this.expectHeard({ part: `${name} moved to position` });
    await keyboard.press("Escape");
    await this.expectHeard({ part: `Moving ${name} cancelled` });
  }

  /**
   * Lets the page run its zero-delay timers. The list starts listening for arrow keys in one,
   * queued by the Space that picked the item up (dnd-kit's keyboard sensor), and Chrome handles
   * input before timers, so an arrow key sent as soon as "Picked up" is heard could arrive first
   * and be lost (CI, 2026-12-22: 11 ms after Space). A timer queued now runs after that one.
   */
  async #sensorListening(): Promise<void> {
    await this.places.scope.page().evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  }

  /** What a screen reader last heard about a move (the list's live region, a `status`). */
  async heard(): Promise<string> {
    const said = await this.places.scope.page().getByRole("status").allTextContents();
    return said.find((text) => / of \d+\.$/.test(text)) ?? "";
  }

  /** A screen reader last heard `text` (or text containing `part`) about a move. */
  async expectHeard(text: string | { readonly part: string }): Promise<void> {
    if (typeof text === "string") await expect.poll(() => this.heard()).toBe(text);
    else await expect.poll(() => this.heard()).toContain(text.part);
  }
}

async function centre(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error("The element has no box");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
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
  const touch = (await app.isSingle()) ? app.single.touch : undefined;
  return new BookmarkRows(await app.expectPlaces(), touch);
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
