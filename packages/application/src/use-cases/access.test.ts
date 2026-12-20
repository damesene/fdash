import { OWNER_IDENTITY, unwrap, VfsPath } from "@fdash/domain";
import { describe, expect, it } from "vitest";
import { RootResolver } from "../mounts/root-resolver.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import { InMemoryUserSettingsRepository } from "../testing/in-memory-settings-repositories.ts";
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import { createUseCases, type UseCases } from "./use-cases.ts";

/**
 * A3: no use case acts without asking the AccessPolicy. Every use case from `createUseCases` must
 * have a probe here (the first test fails otherwise); each probe runs it under a deny-all policy and
 * asserts it was refused or showed nothing, and that the policy was asked.
 */

type Probe = (useCases: UseCases) => Promise<"denied" | "nothingVisible" | "allowed">;

const file = unwrap(VfsPath.parseText("media:/docs/a.txt"));
const denied = (result: { readonly ok: boolean }) => (result.ok ? "allowed" : "denied");

const PROBES: Record<keyof UseCases, Probe> = {
  listRoots: async (useCases) =>
    (await useCases.listRoots.execute(OWNER_IDENTITY)).length === 0 ? "nothingVisible" : "allowed",
  getRoot: async (useCases) => denied(await useCases.getRoot.execute(OWNER_IDENTITY, file)),
  listDirectory: async (useCases) =>
    denied(await useCases.listDirectory.execute(OWNER_IDENTITY, file.rootPath, { showHidden: true })),
  statEntry: async (useCases) => denied(await useCases.statEntry.execute(OWNER_IDENTITY, file)),
  readContent: async (useCases) => denied(await useCases.readContent.execute(OWNER_IDENTITY, file)),
  getSettings: async (useCases) => denied(await useCases.getSettings.execute(OWNER_IDENTITY)),
  updateSettings: async (useCases) =>
    denied(await useCases.updateSettings.execute(OWNER_IDENTITY, { showHidden: true }, 0)),
};

function build(decision: "allow" | "deny") {
  const clock = new FakeClock();
  const access = new FixedAccessPolicy(decision);
  const roots = new InMemoryRootRegistry([
    new InMemoryVfs({ rootId: "media" as never, clock }).seedFile("/docs/a.txt", "a"),
    new InMemoryVfs({ rootId: "backup" as never, clock }),
  ]);
  const resolver = new RootResolver({ registry: roots, clock, idleGraceMs: 1000 });
  return {
    access,
    useCases: createUseCases({ roots, resolver, access, settings: new InMemoryUserSettingsRepository() }),
  };
}

describe("access policy coverage", () => {
  it("has a probe for every use case", () => {
    expect(Object.keys(build("allow").useCases).sort()).toEqual(Object.keys(PROBES).sort());
  });

  it.each(Object.entries(PROBES))(
    "%s refuses or hides everything under a deny-all policy",
    async (_name, probe) => {
      const { access, useCases } = build("deny");
      expect(await probe(useCases)).not.toBe("allowed");
      expect(access.checks.length).toBeGreaterThan(0);
    },
  );

  it.each(Object.entries(PROBES))("%s works under the v1 allow-all policy", async (_name, probe) => {
    const { access, useCases } = build("allow");
    expect(await probe(useCases)).toBe("allowed");
    expect(access.checks.length).toBeGreaterThan(0);
  });
});
