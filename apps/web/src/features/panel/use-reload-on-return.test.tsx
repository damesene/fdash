// @vitest-environment happy-dom
import type { EntryDto } from "@fdash-app/contracts";
import { type CoreClient, createTab, DEFAULT_TAB_DEFAULTS, nameCollator } from "@fdash-app/web-core";
import { folderIn } from "@fdash-app/web-core/testing";
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { fakePlatform } from "../../test-support/fake-platform.ts";
import { answerListing, listingItems } from "../../test-support/listing.ts";
import { renderHookWithApp } from "../../test-support/render.tsx";
import { type PanelView, usePanelView } from "./use-panel-view.ts";
import { useReloadOnReturn } from "./use-reload-on-return.ts";

afterEach(cleanup);

const docs = { rootId: "media", segments: ["docs"] };
const entry = (name: string): EntryDto => ({
  path: { ...docs, segments: [...docs.segments, name] },
  displayName: name,
  kind: "file",
  size: 1,
  mtimeMs: 0,
  isHidden: false,
});

/** A shown folder whose files, and whether the core answers, the test controls. */
async function shownFolder() {
  const disk = { names: ["a.txt"], roots: 0, listings: 0 };
  let answers = Promise.resolve();
  const client: Partial<CoreClient> = {
    listRoots: async () => {
      disk.roots += 1;
      return { ok: true, value: { roots: [] } };
    },
    readListing: async ({ known }, onItem) => {
      disk.listings += 1;
      await answers;
      return answerListing(listingItems(docs, disk.names.map(entry)), known, onItem);
    },
  };
  let now = 0;
  const { platform, signalWindow } = fakePlatform({ now: () => now });
  const folder = folderIn(createTab("t", docs, DEFAULT_TAB_DEFAULTS));
  const collator = nameCollator("en");
  const views: PanelView[] = [];
  const { result, queryClient } = renderHookWithApp(() => {
    useReloadOnReturn(platform);
    const view = usePanelView(folder, collator);
    views.push(view);
    return view;
  }, client);
  await waitFor(() => expect(result.current.status).toBe("ready"));
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  return {
    disk,
    result,
    views,
    queryClient,
    hold: () => {
      let release: () => void = () => undefined;
      answers = new Promise((resolve) => {
        release = resolve;
      });
      return () => release();
    },
    leaveAndReturn: (at: number) =>
      act(async () => {
        signalWindow("blurred");
        now = at;
        signalWindow("focused");
      }),
  };
}

const names = (view: PanelView) => view.rows.map((row) => row.name);

describe("useReloadOnReturn", () => {
  it("loads the shown folder and the roots again and keeps the rows until the new ones are there", async () => {
    const { disk, result, views, hold, leaveAndReturn } = await shownFolder();
    const before = result.current.rows;
    const release = hold();
    views.length = 0;
    disk.names = ["a.txt", "b.txt"];
    await leaveAndReturn(5000);
    expect(disk).toMatchObject({ listings: 2, roots: 2 });
    expect(result.current.rows).toBe(before);
    await act(async () => release());
    await waitFor(() => expect(names(result.current)).toEqual(["..", "a.txt", "b.txt"]));
    expect(views.every((view) => view.status === "ready" && view.rows.length > 0)).toBe(true);
  });

  it("keeps the very same rows when nothing changed", async () => {
    const { disk, result, queryClient, leaveAndReturn } = await shownFolder();
    const before = result.current.rows;
    await leaveAndReturn(5000);
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(disk.listings).toBe(2);
    expect(result.current.rows).toBe(before);
  });

  it("does not start a reload again while one is running", async () => {
    const { disk, hold, leaveAndReturn, queryClient } = await shownFolder();
    const release = hold();
    await leaveAndReturn(5000);
    await leaveAndReturn(60_000);
    expect(disk.listings).toBe(2);
    await act(async () => release());
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    await leaveAndReturn(120_000);
    expect(disk.listings).toBe(3);
  });

  it("asks nothing for folders not shown nor for what live events keep current", async () => {
    const { queryClient, leaveAndReturn } = await shownFolder();
    queryClient.setQueryData(["listing", "/media/other"], []);
    queryClient.setQueryData(["jobs"], []);
    await leaveAndReturn(5000);
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    // Loaded again when it is shown the next time.
    expect(queryClient.getQueryState(["listing", "/media/other"])).toMatchObject({
      isInvalidated: true,
      dataUpdateCount: 1,
    });
    expect(queryClient.getQueryState(["jobs"])?.isInvalidated).toBe(false);
  });
});
