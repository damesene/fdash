import { OWNER_IDENTITY } from "@fdash/domain";
import { describe, expect, it } from "vitest";
import { FakeClock } from "../testing/fake-clock.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import { createUseCases, type UseCases } from "./use-cases.ts";

/**
 * A3: no use case acts without asking the AccessPolicy. Every use case from `createUseCases` must
 * have a probe here (the first test fails otherwise); each probe runs it under a deny-all policy and
 * asserts it was refused or showed nothing, and that the policy was asked.
 */

type Probe = (useCases: UseCases) => Promise<"denied" | "nothingVisible" | "allowed">;

const PROBES: Record<keyof UseCases, Probe> = {
  listRoots: async (useCases) =>
    (await useCases.listRoots.execute(OWNER_IDENTITY)).length === 0 ? "nothingVisible" : "allowed",
};

function build(decision: "allow" | "deny") {
  const clock = new FakeClock();
  const access = new FixedAccessPolicy(decision);
  const roots = new InMemoryRootRegistry([
    new InMemoryVfs({ rootId: "media" as never, clock }),
    new InMemoryVfs({ rootId: "backup" as never, clock }),
  ]);
  return { access, useCases: createUseCases({ roots, access }) };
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
