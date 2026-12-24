import { domainError, err, OWNER_IDENTITY, ok, unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { RootResolver } from "../mounts/root-resolver.ts";
import type { AccessPolicy } from "../ports/access-policy.ts";
import { FakeArchiveProviderFactory } from "../testing/fake-archive-provider-factory.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import { InMemoryUserSettingsRepository } from "../testing/in-memory-settings-repositories.ts";
import { InMemoryUserDataStore } from "../testing/in-memory-user-data-store.ts";
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import { jobTestDeps } from "../testing/job-test-deps.ts";
import { testPath as p } from "../testing/test-path.ts";
import { decodeUtf8 } from "../testing/utf8.ts";
import { createUseCases } from "./use-cases.ts";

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
      userData: new InMemoryUserDataStore([]),
      userDataKeys: [],
      ...jobTestDeps(clock),
    }),
  };
}

describe("read use cases", () => {
  it("lists a directory without hidden items unless asked", async () => {
    const { useCases } = setup();
    const names = async (showHidden: boolean) =>
      unwrap(await useCases.listDirectory.execute(OWNER_IDENTITY, p("/media/docs"), { showHidden }))
        .entries.map((entry) => entry.name)
        .sort();
    expect(await names(false)).toEqual(["a.txt", "sub"]);
    expect(await names(true)).toEqual([".hidden", "a.txt", "sub"]);
  });

  it("filters a listing by name before paging, across the provider's pages", async () => {
    const clock = new FakeClock();
    const media = new InMemoryVfs({ rootId: "media" as never, clock, pageSize: 3 });
    for (const name of ["a-folder", "b", "c", "d-my-file", "e", "f", "g", "MyFolder", ".my-hidden", "zz"]) {
      media.seedFile(`/big/${name}`, "x");
    }
    const roots = new InMemoryRootRegistry([media]);
    const useCases = createUseCases({
      roots,
      resolver: new RootResolver({ registry: roots, clock, idleGraceMs: 1000 }),
      access: new FixedAccessPolicy("allow"),
      settings: new InMemoryUserSettingsRepository(),
      userData: new InMemoryUserDataStore([]),
      userDataKeys: [],
      ...jobTestDeps(clock),
    });
    const list = (options: { filter?: string; cursor?: string; limit?: number; showHidden?: boolean }) =>
      useCases.listDirectory.execute(OWNER_IDENTITY, p("/media/big"), { showHidden: false, ...options });

    // Unfiltered, the provider's pages come through as they are (hidden entries dropped).
    const first = unwrap(await list({}));
    expect(first.entries.map((entry) => entry.name)).toEqual(["MyFolder", "a-folder"]);
    expect(first.complete).toBe(false);

    // "m f" matches on word starts; one page holds at least `limit` matches unless it is the last.
    const page = unwrap(await list({ filter: "m f", limit: 1 }));
    expect(page.entries.map((entry) => entry.name)).toEqual(["MyFolder"]);
    expect(page.complete).toBe(false);
    const rest = unwrap(
      await list({ filter: "m f", limit: 1, ...(page.cursor === undefined ? {} : { cursor: page.cursor }) }),
    );
    expect(rest.entries.map((entry) => entry.name)).toEqual(["d-my-file"]);
    const last = unwrap(
      await list({ filter: "m f", limit: 1, ...(rest.cursor === undefined ? {} : { cursor: rest.cursor }) }),
    );
    expect(last).toEqual({ entries: [], complete: true });

    // Without a limit the whole folder is read; hidden entries stay hidden unless asked for.
    const all = unwrap(await list({ filter: "my" }));
    expect(all.entries.map((entry) => entry.name)).toEqual(["MyFolder", "d-my-file"]);
    expect(all.complete).toBe(true);
    const hidden = unwrap(await list({ filter: "my", showHidden: true }));
    expect(hidden.entries.map((entry) => entry.name)).toEqual([".my-hidden", "MyFolder", "d-my-file"]);
  });

  it("refuses a listing whose cursor repeats instead of filtering it forever", async () => {
    const { media, useCases } = setup();
    let calls = 0;
    media.list = () => {
      calls += 1;
      // The listing ends at last, so a loop fails the test instead of hanging it.
      const complete = calls > 5;
      return Promise.resolve(ok({ entries: [], complete, ...(complete ? {} : { cursor: "again" }) }));
    };
    const list = (options: { filter?: string; cursor?: string }) =>
      useCases.listDirectory.execute(OWNER_IDENTITY, p("/media/docs"), { showHidden: false, ...options });
    const filtered = await list({ filter: "a" });
    expect(!filtered.ok && filtered.error.code).toBe("PLUGIN_ERROR");
    expect(calls).toBe(2);
    // A client that follows the cursor page by page is told as well.
    expect(unwrap(await list({})).cursor).toBe("again");
    const next = await list({ cursor: "again" });
    expect(!next.ok && next.error.code).toBe("PLUGIN_ERROR");
  });

  it("filters a page of 150,000 entries (more than a spread call takes as arguments)", async () => {
    const clock = new FakeClock();
    const media = new InMemoryVfs({ rootId: "media" as never, clock });
    for (let index = 0; index < 150_000; index += 1) media.seedFile(`/huge/f${index}`, "");
    const roots = new InMemoryRootRegistry([media]);
    const useCases = createUseCases({
      roots,
      resolver: new RootResolver({ registry: roots, clock, idleGraceMs: 1000 }),
      access: new FixedAccessPolicy("allow"),
      settings: new InMemoryUserSettingsRepository(),
      userData: new InMemoryUserDataStore([]),
      userDataKeys: [],
      ...jobTestDeps(clock),
    });
    const listing = unwrap(
      await useCases.listDirectory.execute(OWNER_IDENTITY, p("/media/huge"), {
        showHidden: false,
        filter: "f",
      }),
    );
    expect(listing.entries).toHaveLength(150_000);
  });

  it("reads a whole file or a range checked against its size", async () => {
    const { useCases } = setup();
    const whole = unwrap(await useCases.readContent.execute(OWNER_IDENTITY, p("/media/docs/a.txt")));
    expect(whole.entry.size).toBe(10);
    expect(whole.range).toBeUndefined();
    expect(await text(whole.data)).toBe("0123456789");
    const part = unwrap(
      await useCases.readContent.execute(OWNER_IDENTITY, p("/media/docs/a.txt"), (size) =>
        ok({ start: 2, end: size }),
      ),
    );
    expect(part.range).toEqual({ start: 2, end: 10 });
    expect(await text(part.data)).toBe("23456789");
    const unsatisfiable = await useCases.readContent.execute(OWNER_IDENTITY, p("/media/docs/a.txt"), () =>
      err(domainError("VALIDATION_ERROR", "Range not satisfiable")),
    );
    expect(unsatisfiable.ok).toBe(false);
  });

  it("follows a symlink to a file inside the root and refuses directories", async () => {
    const { media, useCases } = setup();
    unwrap(await media.symlink(p("/media/link"), p("/media/docs/a.txt")));
    const linked = unwrap(await useCases.readContent.execute(OWNER_IDENTITY, p("/media/link")));
    expect(linked.entry.path.equals(p("/media/docs/a.txt"))).toBe(true);
    expect(linked.requestedName).toBe("link");
    const directory = await useCases.readContent.execute(OWNER_IDENTITY, p("/media/docs"));
    expect(!directory.ok && directory.error.code).toBe("VALIDATION_ERROR");
  });

  it("names the root of a path, configured or mounted", async () => {
    const { useCases } = setup();
    expect(
      unwrap(await useCases.getRoot.execute(OWNER_IDENTITY, p("/media/docs/a.txt"))).path.equals(p("/media")),
    ).toBe(true);
    const mounted = await useCases.getRoot.execute(OWNER_IDENTITY, p("/media/docs/a.zip//acme-zip.zip:/x"));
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
      userData: new InMemoryUserDataStore([]),
      userDataKeys: [],
      ...jobTestDeps(clock),
    });
    const root = await useCases.getRoot.execute(OWNER_IDENTITY, p("/media/b.zip//acme-zip.zip:/"));
    expect(root.ok && root.value.label).toBe("b.zip");
  });

  it("checks read access on a symlink's target too", async () => {
    const clock = new FakeClock();
    const media = new InMemoryVfs({
      rootId: "media" as never,
      clock,
      capabilities: { supportsSymlinks: true },
    }).seedFile("/secret/a.txt", "s");
    unwrap(await media.symlink(p("/media/open-link"), p("/media/secret/a.txt")));
    const roots = new InMemoryRootRegistry([media]);
    const access: AccessPolicy = {
      check: async (_identity, _action, resource) =>
        resource.kind === "path" && resource.path.toString().startsWith("/media/secret")
          ? err(domainError("PERMISSION_DENIED", "No"))
          : ok(undefined),
    };
    const useCases = createUseCases({
      roots,
      resolver: new RootResolver({ registry: roots, clock, idleGraceMs: 1 }),
      access,
      settings: new InMemoryUserSettingsRepository(),
      userData: new InMemoryUserDataStore([]),
      userDataKeys: [],
      ...jobTestDeps(clock),
    });
    const result = await useCases.readContent.execute(OWNER_IDENTITY, p("/media/open-link"));
    expect(!result.ok && result.error.code).toBe("PERMISSION_DENIED");
  });
});
