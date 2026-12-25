// @vitest-environment happy-dom
import { folderOf } from "@fdash-app/web-core";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceStore } from "../../features/workspace/workspace-store.ts";
import { testModuleHost } from "../../test-support/module-host.ts";
import { renderWithApp } from "../../test-support/render.tsx";
import { TabSetsRuntime } from "./tab-sets-runtime.ts";

afterEach(cleanup);

const movies = { rootId: "media", segments: ["Movies"] };
const music = { rootId: "media", segments: ["Music"] };

interface SaveItemRequest {
  readonly params: { readonly key: string; readonly id: string };
  readonly body: { readonly value: unknown };
}

interface Item {
  readonly id: string;
  readonly revision: number;
  readonly updatedAt: number;
  readonly value: unknown;
}

function setup(failSave = false) {
  let items: Item[] = [
    { id: "s1", revision: 1, updatedAt: 1, value: { name: "Work", panels: [[music], []] } },
  ];
  const client = {
    getUserData: vi.fn(async () => ({
      ok: true as const,
      value: { shape: "collection" as const, key: "tab-sets", items },
    })),
    saveUserDataItem: vi.fn(async ({ params: { id }, body: { value } }: SaveItemRequest) => {
      if (failSave) {
        return {
          ok: false as const,
          error: { kind: "network" as const, message: "Offline" },
        };
      }
      const item = { id, revision: 1, updatedAt: 2, value };
      items = [...items, item];
      return { ok: true as const, value: item };
    }),
  };
  const store = new WorkspaceStore();
  store.dispatch({ type: "navigate", location: movies });
  const notices: string[] = [];
  const runtime = new TabSetsRuntime(
    testModuleHost(store, { client, notify: (message) => void notices.push(message) }),
  );
  const stop = runtime.subscribe(() => undefined);
  return { runtime, store, client, notices, stop };
}

const save = (runtime: TabSetsRuntime, store: WorkspaceStore) =>
  runtime.commands
    .find((command) => command.id === "tabSet.save")
    ?.run({ workspace: store.getState() } as never);

describe("tab sets in the shell", () => {
  it("asks for a name and saves the open tabs as a new item of the tab sets collection", async () => {
    const { runtime, store, client, notices, stop } = setup();
    await vi.waitFor(() => expect(runtime.sets.map((set) => set.value.name)).toEqual(["Work"]));
    await save(runtime, store);
    renderWithApp(runtime.overlay());
    fireEvent.change(await screen.findByRole("textbox", { name: "tabSets.name" }), {
      target: { value: " Films " },
    });
    runtime.save("Films");
    await vi.waitFor(() => expect(notices).toEqual(["tabSets.saved"]));
    expect(client.saveUserDataItem).toHaveBeenCalledWith({
      params: { key: "tab-sets", id: "new-id" },
      body: { value: { name: "Films", panels: [[movies], []] } },
    });
    expect(runtime.overlay()).toBeNull();
    await vi.waitFor(() => expect(runtime.sets.map((set) => set.value.name)).toEqual(["Films", "Work"]));
    expect(runtime.folderGroups().map((group) => group.folders.map((folder) => folder.name))).toEqual([
      ["/media/Movies"],
      ["/media/Music"],
    ]);
    stop();
  });

  it("keeps the dialog open with the error when saving fails", async () => {
    const { runtime, store, notices, stop } = setup(true);
    await save(runtime, store);
    runtime.save("Films");
    await vi.waitFor(() => expect(runtime.saving).toMatchObject({ busy: false }));
    expect(runtime.saving?.error).not.toBeNull();
    expect(notices).toEqual([]);
    runtime.closeSave();
    expect(runtime.overlay()).toBeNull();
    stop();
  });

  it("opens the menu of the saved sets; a set opens with Undo, its + adds its tabs", async () => {
    const store = new WorkspaceStore();
    store.dispatch({ type: "navigate", location: movies });
    const posted: { message: string; action?: { label: string; commandId: string } }[] = [];
    const runs: string[] = [];
    const client = {
      getUserData: vi.fn(async () => ({
        ok: true as const,
        value: {
          shape: "collection" as const,
          key: "tab-sets",
          items: [{ id: "s1", revision: 1, updatedAt: 1, value: { name: "Work", panels: [[music], []] } }],
        },
      })),
    };
    const runtime = new TabSetsRuntime(
      testModuleHost(store, {
        client,
        notify: (message, _tone, action) =>
          void posted.push({ message, ...(action === undefined ? {} : { action }) }),
        run: (commandId, extra) => void runs.push(`${commandId} ${extra?.targetItem ?? ""}`),
      }),
    );
    const stop = runtime.subscribe(() => undefined);
    await vi.waitFor(() => expect(runtime.sets).toHaveLength(1));
    const command = (id: string) => runtime.commands.find((candidate) => candidate.id === id);
    const context = (targetItem?: string) =>
      ({
        workspace: store.getState(),
        dispatch: store.dispatch,
        newTabId: store.newTabId,
        tabDefaults: { sort: { key: "name", dir: "asc" }, viewMode: "details", showHidden: false },
        ...(targetItem === undefined ? {} : { targetItem }),
      }) as never;

    await command("tabSet.choose")?.run(context());
    renderWithApp(<>{runtime.overlay()}</>);
    const menu = await screen.findByRole("menu", { name: "tabSets.menu" });
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.getAttribute("aria-label")),
    ).toEqual(["Work", "tabSets.add"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "tabSets.add" }));
    expect(runs).toEqual(["tabSet.add s1"]);
    expect(runtime.overlay()).toBeNull();

    await command("tabSet.open")?.run(context("s1"));
    expect(posted.at(-1)).toEqual({
      message: "tabSets.opened",
      action: { label: "tabSets.undo", commandId: "tabSet.undo" },
    });
    await command("tabSet.add")?.run(context("s1"));
    expect(posted.at(-1)).toEqual({ message: "tabSets.addedNone" });
    await command("tabSet.undo")?.run(context());
    expect(posted.at(-1)).toEqual({ message: "tabSets.restored" });
    expect(store.getState().panels[0].tabs.map(folderOf)).toEqual([movies]);
    stop();
  });
});
