import { ActionBarOrderSchema, defineUserData, VfsPathSchema } from "@fdash-app/contracts";
import type { CoreClient } from "@fdash-app/web-core";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { userDataAccess } from "./user-data-sync.ts";

const NOTES = defineUserData({
  key: "notes",
  shape: "document",
  // Any contract schema serves: web-core and the app do not depend on zod.
  schema: ActionBarOrderSchema,
  schemaVersion: 1,
  limits: {},
  empty: { browsing: [], selection: [] },
});
const SETS = defineUserData({
  key: "sets",
  shape: "collection",
  schema: VfsPathSchema,
  schemaVersion: 1,
  limits: {},
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("per-user data kept current for modules", () => {
  it("loads a document while watched, shows the empty value before and saves changes", async () => {
    let stored = { revision: 0, value: { browsing: [] as string[], selection: [] as string[] } };
    const client = {
      getUserData: async () => ({ ok: true, value: { shape: "document", key: "notes", ...stored } }),
      saveUserDocument: async ({
        body: { value },
        revision,
      }: {
        body: { value: typeof stored.value };
        revision: number;
      }) => {
        stored = { revision: revision + 1, value };
        return { ok: true, value: { shape: "document", key: "notes", ...stored } };
      },
    } as unknown as CoreClient;
    const notes = userDataAccess(client, new QueryClient()).document(NOTES);
    expect(notes.value).toEqual({ browsing: [], selection: [] });
    const listener = vi.fn();
    const stop = notes.subscribe(listener);
    await settle();
    expect(await notes.change((value) => ({ ...value, browsing: ["a"] }))).toBeNull();
    expect(notes.value).toEqual({ browsing: ["a"], selection: [] });
    expect(listener).toHaveBeenCalled();
    stop();
  });

  it("lists a collection's items and reloads them after a change", async () => {
    const items = [{ id: "a", revision: 1, updatedAt: 0, value: { rootId: "media", segments: [] } }];
    const getUserData = vi.fn(async () => ({ ok: true, value: { shape: "collection", key: "sets", items } }));
    const saveUserDataItem = vi.fn(async () => ({ ok: true, value: items[0] }));
    const client = { getUserData, saveUserDataItem } as unknown as CoreClient;
    const sets = userDataAccess(client, new QueryClient()).collection(SETS);
    const stop = sets.subscribe(() => undefined);
    await settle();
    expect(sets.items.map((item) => item.value.rootId)).toEqual(["media"]);
    const backup = { rootId: "backup", segments: [] };
    expect(await sets.save("b", backup)).toBeNull();
    expect(saveUserDataItem).toHaveBeenCalledWith({
      params: { key: "sets", id: "b" },
      body: { value: backup },
    });
    await settle();
    expect(getUserData).toHaveBeenCalledTimes(2);
    stop();
  });
});
