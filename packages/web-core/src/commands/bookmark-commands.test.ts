import type { BookmarkDto, VfsPathDto } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import { BOOKMARK_COMMANDS, BOOKMARK_ROW_ITEMS, type BookmarkContext } from "./bookmark-commands.ts";
import { CommandRegistry } from "./command-registry.ts";

const movies: VfsPathDto = { rootId: "media", segments: ["Movies"] };
const music: VfsPathDto = { rootId: "media", segments: ["Music"] };
const bookmarks: readonly BookmarkDto[] = [{ path: movies }, { path: music }];
/** The last segment of a test path (all are text). */
const name = (path: VfsPathDto): string => {
  const last = path.segments.at(-1);
  return typeof last === "string" ? last : "";
};

function setup() {
  const registry = new CommandRegistry<BookmarkContext>();
  for (const command of BOOKMARK_COMMANDS) registry.register(command);
  const calls: string[] = [];
  const context = (targetBookmark?: VfsPathDto): BookmarkContext => ({
    bookmarks,
    ...(targetBookmark === undefined ? {} : { targetBookmark }),
    removeBookmark: (path) => calls.push(`remove ${name(path)}`),
    moveBookmark: (path, by) => calls.push(`move ${name(path)} ${by}`),
  });
  const enabled = (target?: VfsPathDto) =>
    BOOKMARK_ROW_ITEMS.map((item) => registry.isEnabled(item.commandId, context(target)));
  return { registry, calls, context, enabled };
}

describe("bookmark row commands", () => {
  it("move the target bookmark up or down and remove it", async () => {
    const { registry, calls, context } = setup();
    await registry.execute("bookmark.moveDown", context(movies));
    await registry.execute("bookmark.moveUp", context(music));
    await registry.execute("bookmark.removeItem", context(music));
    expect(calls).toEqual(["move Movies 1", "move Music -1", "remove Music"]);
  });

  it("are enabled only where they change something, and never without a target", () => {
    const { enabled } = setup();
    // Move up, Move down, Remove.
    expect(enabled(movies)).toEqual([false, true, true]);
    expect(enabled(music)).toEqual([true, false, true]);
    expect(enabled({ rootId: "media", segments: ["Gone"] })).toEqual([false, false, false]);
    expect(enabled()).toEqual([false, false, false]);
  });
});
