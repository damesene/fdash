import { OWNER_IDENTITY, type UserIdentity, unwrap } from "@fdash/domain";
import { describe, expect, it } from "vitest";
import { RootResolver } from "../mounts/root-resolver.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import {
  InMemoryBookmarkRepository,
  InMemoryTabSetRepository,
  InMemoryUserSettingsRepository,
} from "../testing/in-memory-settings-repositories.ts";
import { InMemoryUserDataStore } from "../testing/in-memory-user-data-store.ts";
import { jobTestDeps } from "../testing/job-test-deps.ts";
import { testPath as p } from "../testing/test-path.ts";
import { createUseCases } from "./use-cases.ts";

const guest: UserIdentity = { id: "guest" as never, displayName: "Guest" };

function setup() {
  const clock = new FakeClock(5_000);
  const roots = new InMemoryRootRegistry([]);
  const deps = {
    ...jobTestDeps(clock),
    roots,
    resolver: new RootResolver({ registry: roots, clock, idleGraceMs: 1000 }),
    access: new FixedAccessPolicy("allow"),
    settings: new InMemoryUserSettingsRepository(),
    tabSets: new InMemoryTabSetRepository(),
    bookmarks: new InMemoryBookmarkRepository(),
    userData: new InMemoryUserDataStore([]),
    userDataKeys: [],
  };
  return { events: deps.events, clock, useCases: createUseCases(deps) };
}

const work = { id: "work", name: "Work", panels: [[p("/media/a"), p("/media/b")], [p("/backup")]] } as const;

describe("saved tab sets", () => {
  it("creates, replaces and deletes a tab set by revision, announcing each change", async () => {
    const { useCases, events, clock } = setup();
    const created = unwrap(await useCases.saveTabSet.execute(OWNER_IDENTITY, work, undefined));
    expect(created).toMatchObject({ id: "work", ownerId: OWNER_IDENTITY.id, revision: 1, updatedAt: 5_000 });
    clock.advance(10);
    const renamed = unwrap(await useCases.saveTabSet.execute(OWNER_IDENTITY, { ...work, name: "Job" }, 1));
    expect(renamed).toMatchObject({ name: "Job", revision: 2, updatedAt: 5_010 });
    expect(unwrap(await useCases.listTabSets.execute(OWNER_IDENTITY)).map((set) => set.name)).toEqual([
      "Job",
    ]);
    unwrap(await useCases.deleteTabSet.execute(OWNER_IDENTITY, "work", 2));
    expect(unwrap(await useCases.listTabSets.execute(OWNER_IDENTITY))).toEqual([]);
    expect(events.ofType("tabSets.changed")).toEqual([
      { type: "tabSets.changed", userId: OWNER_IDENTITY.id, id: "work", revision: 1 },
      { type: "tabSets.changed", userId: OWNER_IDENTITY.id, id: "work", revision: 2 },
      { type: "tabSets.changed", userId: OWNER_IDENTITY.id, id: "work" },
    ]);
  });

  it("refuses stale revisions and creating an existing set, announces nothing then, and keeps users apart", async () => {
    const { useCases, events } = setup();
    unwrap(await useCases.saveTabSet.execute(OWNER_IDENTITY, work, undefined));
    const again = await useCases.saveTabSet.execute(OWNER_IDENTITY, work, undefined);
    expect(!again.ok && again.error).toMatchObject({ code: "CONFLICT", details: { currentRevision: 1 } });
    const stale = await useCases.deleteTabSet.execute(OWNER_IDENTITY, "work", 7);
    expect(!stale.ok && stale.error.code).toBe("CONFLICT");
    expect(unwrap(await useCases.listTabSets.execute(guest))).toEqual([]);
    const foreign = await useCases.deleteTabSet.execute(guest, "work", 1);
    expect(!foreign.ok && foreign.error.code).toBe("NOT_FOUND");
    expect(events.ofType("tabSets.changed")).toHaveLength(1);
  });
});

describe("bookmarks", () => {
  it("starts empty at revision 0 and replaces the list by revision, announcing each change", async () => {
    const { useCases, events } = setup();
    expect(unwrap(await useCases.getBookmarks.execute(OWNER_IDENTITY))).toEqual({ value: [], revision: 0 });
    const list = [{ path: p("/media/Movies"), label: "Films" }, { path: p("/backup") }];
    const saved = unwrap(await useCases.saveBookmarks.execute(OWNER_IDENTITY, list, 0));
    expect(saved).toEqual({ value: list, revision: 1 });
    const stale = await useCases.saveBookmarks.execute(OWNER_IDENTITY, [], 0);
    expect(!stale.ok && stale.error).toMatchObject({ code: "CONFLICT", details: { currentRevision: 1 } });
    expect(unwrap(await useCases.getBookmarks.execute(guest)).revision).toBe(0);
    expect(events.ofType("bookmarks.changed")).toEqual([
      { type: "bookmarks.changed", userId: OWNER_IDENTITY.id, revision: 1 },
    ]);
  });
});
