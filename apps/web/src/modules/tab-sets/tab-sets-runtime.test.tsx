// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceStore } from "../../features/workspace/workspace-store.ts";
import { testModuleHost } from "../../test-support/module-host.ts";
import { renderWithApp } from "../../test-support/render.tsx";
import { TabSetsRuntime } from "./tab-sets-runtime.ts";

afterEach(cleanup);

const movies = { rootId: "media", segments: ["Movies"] };
const music = { rootId: "media", segments: ["Music"] };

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
    saveUserDataItem: vi.fn(async (_key: string, id: string, value: unknown) => {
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
    renderWithApp(<>{runtime.overlay()}</>);
    fireEvent.change(await screen.findByRole("textbox", { name: "tabSets.name" }), {
      target: { value: " Films " },
    });
    runtime.save("Films");
    await vi.waitFor(() => expect(notices).toEqual(["tabSets.saved"]));
    expect(client.saveUserDataItem).toHaveBeenCalledWith(
      "tab-sets",
      "new-id",
      { name: "Films", panels: [[movies], []] },
      undefined,
    );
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
});
