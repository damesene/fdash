import type { VfsPathDto } from "@fdash-app/contracts";
import { type CoreClient, NOT_IN_PAGE, type ScreenOption } from "@fdash-app/web-core";
import { expect, it } from "vitest";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";
import { type ScreenShell, tabScreenHost } from "./tab-screen-host.ts";

const FOLDER: VfsPathDto = { rootId: "work", segments: [] };

function hostOf(isAttended: boolean) {
  const done: string[] = [];
  const note = (what: string) => {
    done.push(what);
    return null;
  };
  const shell: Partial<ScreenShell> = {
    isAttended: () => isAttended,
    openPluginSettings: () => note("settings"),
    showFile: () => note("show"),
    viewFile: () => note("view"),
    pickFolder: async () => {
      done.push("choose");
      return FOLDER;
    },
  };
  const host = tabScreenHost({
    client: {} as CoreClient,
    store: {} as WorkspaceStore,
    tabId: "1",
    screen: {} as ScreenOption,
    shell: () => shell as ScreenShell,
  });
  const all = async () => [
    host.openSettings(undefined),
    host.showFile(FOLDER, false),
    host.showFile(FOLDER, true),
    await host.chooseFiles(undefined),
  ];
  return { done, all };
}

it("takes the user elsewhere only out of the screen they are in", async () => {
  const { done, all } = hostOf(false);
  const refused = NOT_IN_PAGE;
  expect(await all()).toMatchObject([refused, refused, refused, refused]);
  expect(done).toEqual([]);
});

it("does what the screen asks while the user is in it", async () => {
  const { done, all } = hostOf(true);
  expect(await all()).toMatchObject([null, null, null, [{ path: FOLDER, kind: "directory" }]]);
  expect(done).toEqual(["settings", "show", "view", "choose"]);
});
