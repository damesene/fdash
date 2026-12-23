import { ActionBarOrderSchema, defineUserData, VfsPathSchema } from "@fdash-app/contracts";
import { describe, expect, it, vi } from "vitest";
import type { CoreClient } from "../ports/core-client.ts";
import { changeDocument, itemsOf, readDocument } from "./user-data-client.ts";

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

const document = (revision: number, value: unknown) => ({
  ok: true as const,
  value: { shape: "document" as const, key: "notes", revision, value },
});
const conflict = {
  ok: false as const,
  error: { kind: "api" as const, code: "CONFLICT" as const, message: "stale" },
};

describe("the per-user data client", () => {
  it("checks a value with the key's declaration", async () => {
    const client = {
      getUserData: async () => document(1, { browsing: [3], selection: [] }),
    } as unknown as CoreClient;
    expect(await readDocument(client, NOTES)).toMatchObject({ ok: false, error: { kind: "protocol" } });
    const items = itemsOf(SETS, {
      shape: "collection",
      key: "sets",
      items: [
        { id: "a", revision: 1, updatedAt: 0, value: { rootId: "media", segments: [] } },
        { id: "b", revision: 2, updatedAt: 0, value: { rootId: 2 } },
      ],
    });
    expect(items.ok && items.value.map((item) => item.id)).toEqual(["a"]);
  });

  it("reapplies a change once on top of a newer document after a conflict", async () => {
    const saveUserDocument = vi
      .fn()
      .mockResolvedValueOnce(conflict)
      .mockImplementation(
        async ({ body: { value }, revision }: { body: { value: unknown }; revision: number }) =>
          document(revision + 1, value),
      );
    const getUserData = vi.fn(async () => document(4, { browsing: ["other"], selection: [] }));
    const client = { getUserData, saveUserDocument } as unknown as CoreClient;
    const known = { revision: 3, value: { browsing: [], selection: [] } };
    const saved = await changeDocument(client, NOTES, known, (bar) => ({
      ...bar,
      browsing: [...bar.browsing, "mine"],
    }));
    expect(saved).toEqual({
      ok: true,
      value: { revision: 5, value: { browsing: ["other", "mine"], selection: [] } },
    });
    expect(
      saveUserDocument.mock.calls.map((call: unknown[]) => (call[0] as { revision: number }).revision),
    ).toEqual([3, 4]);
  });

  it("gives up after a second conflict, and reads the document first when none is known", async () => {
    const saveUserDocument = vi.fn(async () => conflict);
    const getUserData = vi.fn(async () => document(1, { browsing: [], selection: [] }));
    const client = { getUserData, saveUserDocument } as unknown as CoreClient;
    expect(await changeDocument(client, NOTES, undefined, (bar) => bar)).toEqual(conflict);
    expect(getUserData).toHaveBeenCalledTimes(2);
    expect(saveUserDocument).toHaveBeenCalledTimes(2);
  });
});
