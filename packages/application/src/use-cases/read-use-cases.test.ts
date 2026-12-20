import { domainError, err, OWNER_IDENTITY, ok, unwrap, VfsPath } from "@fdash/domain";
import { describe, expect, it } from "vitest";
import { RootResolver } from "../mounts/root-resolver.ts";
import type { AccessPolicy } from "../ports/access-policy.ts";
import { FakeArchiveProviderFactory } from "../testing/fake-archive-provider-factory.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import {
  InMemoryBookmarkRepository,
  InMemoryTabSetRepository,
  InMemoryUserSettingsRepository,
} from "../testing/in-memory-settings-repositories.ts";
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import { jobTestDeps } from "../testing/job-test-deps.ts";
import { decodeUtf8 } from "../testing/utf8.ts";
import { createUseCases } from "./use-cases.ts";

const p = (text: string) => unwrap(VfsPath.parseText(text));

async function text(source: AsyncIterable<Uint8Array>): Promise<string> {
  const chunks: number[] = [];
  for await (const chunk of source) chunks.push(...chunk);
  return decodeUtf8(Uint8Array.from(chunks));
}

function setup() {
  const clock = new FakeClock();
  const media = new InMemoryVfs({ rootId: "media" as never, clock, capabilities: { supportsSymlinks: true } })
    .seedFile("/docs/a.txt", "0123456789")
    .seedFile("/docs/.hidden", "h")
    .seedDir("/docs/sub");
  const roots = new InMemoryRootRegistry([media]);
  const resolver = new RootResolver({ registry: roots, clock, idleGraceMs: 1000 });
  return {
    media,
    useCases: createUseCases({
      roots,
      resolver,
      access: new FixedAccessPolicy("allow"),
      settings: new InMemoryUserSettingsRepository(),
      tabSets: new InMemoryTabSetRepository(),
      bookmarks: new InMemoryBookmarkRepository(),
      ...jobTestDeps(clock),
    }),
  };
}

describe("read use cases", () => {
  it("lists a directory without hidden items unless asked", async () => {
    const { useCases } = setup();
    const names = async (showHidden: boolean) =>
      unwrap(await useCases.listDirectory.execute(OWNER_IDENTITY, p("media:/docs"), { showHidden }))
        .entries.map((entry) => entry.name)
        .sort();
    expect(await names(false)).toEqual(["a.txt", "sub"]);
    expect(await names(true)).toEqual([".hidden", "a.txt", "sub"]);
  });

  it("reads a whole file or a range checked against its size", async () => {
    const { useCases } = setup();
    const whole = unwrap(await useCases.readContent.execute(OWNER_IDENTITY, p("media:/docs/a.txt")));
    expect(whole.entry.size).toBe(10);
    expect(whole.range).toBeUndefined();
    expect(await text(whole.data)).toBe("0123456789");
    const part = unwrap(
      await useCases.readContent.execute(OWNER_IDENTITY, p("media:/docs/a.txt"), (size) =>
        ok({ start: 2, end: size }),
      ),
    );
    expect(part.range).toEqual({ start: 2, end: 10 });
    expect(await text(part.data)).toBe("23456789");
    const unsatisfiable = await useCases.readContent.execute(OWNER_IDENTITY, p("media:/docs/a.txt"), () =>
      err(domainError("VALIDATION_ERROR", "Range not satisfiable")),
    );
    expect(unsatisfiable.ok).toBe(false);
  });

  it("follows a symlink to a file inside the root and refuses directories", async () => {
    const { media, useCases } = setup();
    unwrap(await media.symlink(p("media:/link"), p("media:/docs/a.txt")));
    const linked = unwrap(await useCases.readContent.execute(OWNER_IDENTITY, p("media:/link")));
    expect(linked.entry.path.equals(p("media:/docs/a.txt"))).toBe(true);
    expect(linked.requestedName).toBe("link");
    const directory = await useCases.readContent.execute(OWNER_IDENTITY, p("media:/docs"));
    expect(!directory.ok && directory.error.code).toBe("VALIDATION_ERROR");
  });

  it("names the root of a path, configured or mounted", async () => {
    const { useCases } = setup();
    expect(
      unwrap(await useCases.getRoot.execute(OWNER_IDENTITY, p("media:/docs/a.txt"))).path.equals(
        p("media:/"),
      ),
    ).toBe(true);
    const mounted = await useCases.getRoot.execute(OWNER_IDENTITY, p("media:/docs/a.zip//acme-zip.zip:/x"));
    // Without a plugin factory (before M5) mounts cannot be opened.
    expect(!mounted.ok && mounted.error.code).toBe("UNSUPPORTED");
  });

  it("labels a mount with its source file's name", async () => {
    const clock = new FakeClock();
    const media = new InMemoryVfs({ rootId: "media" as never, clock }).seedFile(
      "/b.zip",
      JSON.stringify({ "/x.txt": "x" }),
    );
    const roots = new InMemoryRootRegistry([media]);
    const resolver = new RootResolver({
      registry: roots,
      clock,
      idleGraceMs: 1000,
      factory: new FakeArchiveProviderFactory(clock),
    });
    const useCases = createUseCases({
      roots,
      resolver,
      access: new FixedAccessPolicy("allow"),
      settings: new InMemoryUserSettingsRepository(),
      tabSets: new InMemoryTabSetRepository(),
      bookmarks: new InMemoryBookmarkRepository(),
      ...jobTestDeps(clock),
    });
    const root = await useCases.getRoot.execute(OWNER_IDENTITY, p("media:/b.zip//acme-zip.zip:/"));
    expect(root.ok && root.value.label).toBe("b.zip");
  });

  it("checks read access on a symlink's target too", async () => {
    const clock = new FakeClock();
    const media = new InMemoryVfs({
      rootId: "media" as never,
      clock,
      capabilities: { supportsSymlinks: true },
    }).seedFile("/secret/a.txt", "s");
    unwrap(await media.symlink(p("media:/open-link"), p("media:/secret/a.txt")));
    const roots = new InMemoryRootRegistry([media]);
    const access: AccessPolicy = {
      check: async (_identity, _action, resource) =>
        resource.kind === "path" && resource.path.toString().startsWith("media:/secret")
          ? err(domainError("PERMISSION_DENIED", "No"))
          : ok(undefined),
    };
    const useCases = createUseCases({
      roots,
      resolver: new RootResolver({ registry: roots, clock, idleGraceMs: 1 }),
      access,
      settings: new InMemoryUserSettingsRepository(),
      tabSets: new InMemoryTabSetRepository(),
      bookmarks: new InMemoryBookmarkRepository(),
      ...jobTestDeps(clock),
    });
    const result = await useCases.readContent.execute(OWNER_IDENTITY, p("media:/open-link"));
    expect(!result.ok && result.error.code).toBe("PERMISSION_DENIED");
  });
});
