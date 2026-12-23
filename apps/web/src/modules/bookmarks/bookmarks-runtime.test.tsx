// @vitest-environment happy-dom
import { activeTab } from "@fdash-app/web-core";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceStore } from "../../features/workspace/workspace-store.ts";
import { testModuleHost } from "../../test-support/module-host.ts";
import { renderWithApp } from "../../test-support/render.tsx";
import { BookmarksRuntime } from "./bookmarks-runtime.ts";

afterEach(cleanup);

const movies = { rootId: "media", segments: ["Movies"] };

function setup() {
  let stored: { revision: number; value: unknown } = { revision: 0, value: [] };
  const document = () => ({
    ok: true as const,
    value: { shape: "document" as const, key: "bookmarks", ...stored },
  });
  const client = {
    getUserData: vi.fn(async () => document()),
    saveUserDocument: vi.fn(
      async ({ body: { value }, revision }: { body: { value: unknown }; revision: number }) => {
        stored = { revision: revision + 1, value };
        return document();
      },
    ),
  };
  const store = new WorkspaceStore();
  store.dispatch({ type: "navigate", location: movies });
  const notices: string[] = [];
  const runtime = new BookmarksRuntime(
    testModuleHost(store, { client, notify: (message) => void notices.push(message) }),
  );
  const stop = runtime.subscribe(() => undefined);
  return { runtime, store, client, notices, stop, stored: () => stored };
}

const run = async (runtime: BookmarksRuntime, id: string) => {
  const command = runtime.commands.find((candidate) => candidate.id === id);
  await command?.run({} as never);
};

describe("bookmarks in the shell", () => {
  it("stores a bookmark of the active tab's folder in the per-user data store", async () => {
    const { runtime, store, notices, stop, stored } = setup();
    await vi.waitFor(() => expect(runtime.bookmarks).toEqual([]));
    const context = { workspace: store.getState() };
    const add = runtime.commands.find((command) => command.id === "bookmark.add");
    await add?.run(context as never);
    await vi.waitFor(() => expect(stored()).toEqual({ revision: 1, value: [{ path: movies }] }));
    await vi.waitFor(() => expect(notices).toEqual(["bookmarks.added"]));
    await vi.waitFor(() => expect(runtime.isTabBookmarked(activeTab(store.getState()).id)).toBe(true));
    expect(runtime.folderGroups()[0]?.folders).toEqual([{ path: movies, name: "/media/Movies" }]);
    stop();
  });

  it("opens the active panel's hotlist with Ctrl+D's command and closes it", async () => {
    const { runtime, stop } = setup();
    await run(runtime, "bookmarks.hotlist");
    renderWithApp(runtime.overlay());
    expect(await screen.findByRole("menu", { name: "hotlist.title" })).toBeTruthy();
    runtime.closeHotlist();
    expect(runtime.overlay()).toBeNull();
    stop();
  });
});
