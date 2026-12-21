import { OWNER_IDENTITY, unwrap } from "@fdash/domain";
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
import { createUseCases } from "./use-cases.ts";

function setup() {
  const clock = new FakeClock();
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
  return { events: deps.events, useCases: createUseCases(deps) };
}

describe("settings use cases", () => {
  it("announces a change with its new revision, and nothing for a refused one", async () => {
    const { events, useCases } = setup();
    const updated = unwrap(await useCases.updateSettings.execute(OWNER_IDENTITY, { showHidden: true }, 0));
    expect(events.ofType("settings.changed")).toEqual([
      { type: "settings.changed", userId: OWNER_IDENTITY.id, revision: updated.revision },
    ]);
    const stale = await useCases.updateSettings.execute(OWNER_IDENTITY, { showHidden: false }, 0);
    expect(!stale.ok && stale.error.code).toBe("CONFLICT");
    expect(events.ofType("settings.changed")).toHaveLength(1);
  });
});
