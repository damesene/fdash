import {
  IDEMPOTENCY_KEY_HEADER,
  PlanSchema,
  revisionTag,
  UserCollectionResponseSchema,
  UserDataItemSchema,
  UserDocumentResponseSchema,
  UserSettingsResponseSchema,
} from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { EventClient } from "../harness/events.ts";
import { change, inMedia, refusal } from "../harness/requests.ts";

const basedOn = (revision: number) => ({ "if-match": revisionTag(revision) });

describe("the user's settings", () => {
  const core = useTestedCore();

  it("change only from the revision they are based on", async () => {
    const patch = (body: unknown, headers?: Record<string, string>) =>
      change(core(), "PATCH", "/me/settings", body, headers);
    const read = await core().request("/me/settings");
    const before = UserSettingsResponseSchema.parse(await read.json());
    expect(read.headers.get("etag")).toBe(revisionTag(before.revision));

    const missing = await refusal(await patch({ theme: "dark" }), 400, "VALIDATION_ERROR");
    expect(missing.details).toMatchObject({ reason: "ifMatchRequired" });
    await refusal(await patch({ theme: "dark" }, { "if-match": "*" }), 400, "VALIDATION_ERROR");

    const client = await EventClient.welcomed(core());
    const changed = await patch({ theme: "dark" }, basedOn(before.revision));
    expect(changed.status).toBe(200);
    const after = UserSettingsResponseSchema.parse(await changed.json());
    expect(after.settings).toEqual({ ...before.settings, theme: "dark" });
    expect(after.revision).toBeGreaterThan(before.revision);
    expect((await client.next("settings.changed")).payload).toEqual({ revision: after.revision });
    client.close();
    expect(changed.headers.get("etag")).toBe(revisionTag(after.revision));

    await refusal(await patch({ theme: "light" }, basedOn(before.revision)), 409, "CONFLICT");
    await refusal(await patch({ colour: "red" }, basedOn(after.revision)), 400, "VALIDATION_ERROR");
    const again = UserSettingsResponseSchema.parse(await (await core().request("/me/settings")).json());
    expect(again).toEqual(after);
  });

  it("lose the home folder when it is set to null", async () => {
    const patch = async (homeFolder: unknown) => {
      const read = await core().request("/me/settings");
      const { revision } = UserSettingsResponseSchema.parse(await read.json());
      const changed = await change(core(), "PATCH", "/me/settings", { homeFolder }, basedOn(revision));
      expect(changed.status).toBe(200);
      return UserSettingsResponseSchema.parse(await changed.json()).settings;
    };
    expect((await patch(inMedia("Movies"))).homeFolder).toEqual(inMedia("Movies"));
    expect(await patch(null)).not.toHaveProperty("homeFolder");
  });
});

describe("data of a feature", () => {
  const core = useTestedCore();

  it("is a document with one revision", async () => {
    const read = async () =>
      UserDocumentResponseSchema.parse(await (await core().request("/me/data/bookmarks")).json());
    expect(await read()).toEqual({ shape: "document", key: "bookmarks", revision: 0, value: [] });
    const value = [{ path: inMedia("films"), label: "Films" }];
    const saved = await change(core(), "PUT", "/me/data/bookmarks", { value }, basedOn(0));
    expect(saved.status).toBe(200);
    const document = UserDocumentResponseSchema.parse(await saved.json());
    expect(document.value).toEqual(value);
    expect(saved.headers.get("etag")).toBe(revisionTag(document.revision));
    expect(await read()).toEqual(document);
    const stale = await change(core(), "PUT", "/me/data/bookmarks", { value: [] }, basedOn(0));
    await refusal(stale, 409, "CONFLICT");
    const invalid = { value: [{ path: inMedia(), label: "" }] };
    const refused = await change(core(), "PUT", "/me/data/bookmarks", invalid, basedOn(document.revision));
    await refusal(refused, 400, "VALIDATION_ERROR");
  });

  it("is a collection of items with revisions of their own", async () => {
    const value = { name: "Work", panels: [[inMedia()], []] };
    const item = "/me/data/tab-sets/work";
    const created = await change(core(), "PUT", item, { value });
    expect(created.status).toBe(200);
    const first = UserDataItemSchema.parse(await created.json());
    expect(first).toMatchObject({ id: "work", value });
    // Without a revision it would be created, and it exists.
    expect((await change(core(), "PUT", item, { value })).status).toBe(409);
    const renamed = { ...value, name: "Home" };
    const changed = await change(core(), "PUT", item, { value: renamed }, basedOn(first.revision));
    const second = UserDataItemSchema.parse(await changed.json());
    expect(second.revision).toBeGreaterThan(first.revision);
    const all = await core().request("/me/data/tab-sets");
    expect(UserCollectionResponseSchema.parse(await all.json()).items).toEqual([second]);
    await refusal(await change(core(), "DELETE", item), 400, "VALIDATION_ERROR");
    await refusal(await change(core(), "DELETE", item, undefined, basedOn(first.revision)), 409, "CONFLICT");
    const removed = await change(core(), "DELETE", item, undefined, basedOn(second.revision));
    expect([removed.status, await removed.text()]).toEqual([204, ""]);
    const none = await core().request("/me/data/tab-sets");
    expect(UserCollectionResponseSchema.parse(await none.json()).items).toEqual([]);
  });

  it("has only the keys that features declared, each in its shape", async () => {
    await refusal(await core().request("/me/data/nothing"), 404, "NOT_FOUND");
    const item = await change(core(), "PUT", "/me/data/bookmarks/x", { value: [] });
    await refusal(item, 400, "VALIDATION_ERROR");
    const document = await change(core(), "PUT", "/me/data/tab-sets", { value: [] }, basedOn(0));
    await refusal(document, 400, "VALIDATION_ERROR");
  });
});

describe("a repeated request", () => {
  const core = useTestedCore();
  const plan = (name: string, key: string) =>
    change(core(), "POST", "/plans/mkdir", { parent: inMedia(), name }, { [IDEMPOTENCY_KEY_HEADER]: key });

  it("with the same key gets the first answer", async () => {
    const [first, second] = [await plan("a", "key-00000001"), await plan("a", "key-00000001")];
    const [one, two] = [PlanSchema.parse(await first.json()), PlanSchema.parse(await second.json())];
    expect(two.id).toBe(one.id);
    const other = PlanSchema.parse(await (await plan("a", "key-00000002")).json());
    expect(other.id).not.toBe(one.id);
  });

  it("is refused when it is another request, or the key is none", async () => {
    expect((await plan("b", "key-00000003")).status).toBe(200);
    const other = await plan("c", "key-00000003");
    expect(other.ok).toBe(false);
    await refusal(await plan("d", "short"), 400, "VALIDATION_ERROR");
  });
});
