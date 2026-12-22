import { OWNER_IDENTITY, type UserIdentity, unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { FakeClock } from "../testing/fake-clock.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryUserDataStore } from "../testing/in-memory-user-data-store.ts";
import { RecordingEventPublisher } from "../testing/recording-event-publisher.ts";
import { DeleteUserDataItem, GetUserData, SaveUserDataItem, SaveUserDocument } from "./user-data-store.ts";

const KEYS = [
  { key: "notes", shape: "document" as const },
  { key: "sets", shape: "collection" as const, maxItems: 1 },
];

function deps() {
  const events = new RecordingEventPublisher();
  return {
    events,
    deps: {
      userData: new InMemoryUserDataStore(KEYS, { notes: [] }),
      userDataKeys: KEYS,
      access: new FixedAccessPolicy("allow"),
      events,
      clock: new FakeClock(1000),
    },
  };
}

describe("the per-user data use cases", () => {
  it("store a document by revision, per user, and announce it to the owner's clients", async () => {
    const { deps: d, events } = deps();
    expect(unwrap(await new GetUserData(d).execute(OWNER_IDENTITY, "notes"))).toEqual({
      shape: "document",
      document: { value: [], revision: 0 },
    });
    unwrap(await new SaveUserDocument(d).execute(OWNER_IDENTITY, "notes", ["a"], 0));
    const stale = await new SaveUserDocument(d).execute(OWNER_IDENTITY, "notes", [], 0);
    expect(!stale.ok && stale.error).toMatchObject({ code: "CONFLICT", details: { currentRevision: 1 } });
    const guest: UserIdentity = { id: "guest" as never, displayName: "Guest" };
    expect(unwrap(await new GetUserData(d).execute(guest, "notes"))).toMatchObject({
      document: { revision: 0 },
    });
    expect(events.events).toEqual([
      { type: "userData.changed", userId: OWNER_IDENTITY.id, key: "notes", revision: 1 },
    ]);
  });

  it("store items with the clock's time, enforce the limit and announce deletions without a revision", async () => {
    const { deps: d, events } = deps();
    const saved = unwrap(
      await new SaveUserDataItem(d).execute(OWNER_IDENTITY, "sets", { id: "a", value: 1 }, undefined),
    );
    expect(saved).toEqual({ id: "a", value: 1, revision: 1, updatedAt: 1000 });
    const second = await new SaveUserDataItem(d).execute(
      OWNER_IDENTITY,
      "sets",
      { id: "b", value: 2 },
      undefined,
    );
    expect(!second.ok && second.error.details).toEqual({ limit: 1 });
    unwrap(await new DeleteUserDataItem(d).execute(OWNER_IDENTITY, "sets", "a", 1));
    expect(events.events.at(-1)).toEqual({
      type: "userData.changed",
      userId: OWNER_IDENTITY.id,
      key: "sets",
      id: "a",
    });
  });

  it("replace items by revision, refuse stale revisions and creating an existing item, per user", async () => {
    const { deps: d, events } = deps();
    const save = new SaveUserDataItem(d);
    unwrap(await save.execute(OWNER_IDENTITY, "sets", { id: "a", value: 1 }, undefined));
    const again = await save.execute(OWNER_IDENTITY, "sets", { id: "a", value: 1 }, undefined);
    expect(!again.ok && again.error).toMatchObject({ code: "CONFLICT", details: { currentRevision: 1 } });
    expect(unwrap(await save.execute(OWNER_IDENTITY, "sets", { id: "a", value: 2 }, 1))).toMatchObject({
      revision: 2,
      value: 2,
    });
    const stale = await new DeleteUserDataItem(d).execute(OWNER_IDENTITY, "sets", "a", 1);
    expect(!stale.ok && stale.error.code).toBe("CONFLICT");
    const guest: UserIdentity = { id: "guest" as never, displayName: "Guest" };
    expect(unwrap(await new GetUserData(d).execute(guest, "sets"))).toEqual({
      shape: "collection",
      items: [],
    });
    const foreign = await new DeleteUserDataItem(d).execute(guest, "sets", "a", 2);
    expect(!foreign.ok && foreign.error.code).toBe("NOT_FOUND");
    expect(events.events).toHaveLength(2);
  });

  it("refuse unknown keys and the wrong shape", async () => {
    const { deps: d } = deps();
    const unknown = await new GetUserData(d).execute(OWNER_IDENTITY, "other");
    expect(!unknown.ok && unknown.error.code).toBe("NOT_FOUND");
    const shape = await new SaveUserDocument(d).execute(OWNER_IDENTITY, "sets", [], 0);
    expect(!shape.ok && shape.error.code).toBe("VALIDATION_ERROR");
  });
});
