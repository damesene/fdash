import { type JobId, type ProviderId, type RootId, unwrap, VfsPath } from "@fdash/domain";
import { beforeEach, describe, expect, it } from "vitest";
import { FakeArchiveProviderFactory } from "../testing/fake-archive-provider-factory.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import { RootResolver } from "./root-resolver.ts";

const zip = "acme-zip.zip" as ProviderId;
const p = (text: string): VfsPath => unwrap(VfsPath.parseWire(text));
const names = async (resolver: RootResolver, path: string) => {
  const target = p(path);
  const provider = unwrap(await resolver.provider(target.rootId));
  return unwrap(await provider.list(target))
    .entries.map((entry) => entry.name)
    .sort();
};

describe("RootResolver", () => {
  let clock: FakeClock;
  let factory: FakeArchiveProviderFactory;
  let resolver: RootResolver;

  beforeEach(() => {
    clock = new FakeClock();
    const media = new InMemoryVfs({ rootId: "media" as RootId, clock })
      .seedFile(
        "/a.zip",
        JSON.stringify({ "/dir": null, "/dir/x.txt": "x", "/b.zip": JSON.stringify({ "/y.txt": "y" }) }),
      )
      .seedFile("/notes.txt", "plain text");
    factory = new FakeArchiveProviderFactory(clock);
    resolver = new RootResolver({
      registry: new InMemoryRootRegistry([media]),
      factory,
      clock,
      idleGraceMs: 1000,
    });
  });

  it("opens an archive as a read-only root labelled with the file name", async () => {
    const root = unwrap(
      await resolver.mount({ source: p("media:/a.zip"), providerId: zip }, { kind: "client", id: "c1" }),
    );
    expect(root.id).toBe("media:/a.zip//acme-zip.zip");
    expect(root.label).toBe("a.zip");
    expect(root.capabilities.writable).toBe(false);
    expect(await names(resolver, "media:/a.zip//acme-zip.zip:/")).toEqual(["b.zip", "dir"]);
  });

  it("resolves a path inside nested archives without prior mounting (tab restored after restart)", async () => {
    expect(await names(resolver, "media:/a.zip//acme-zip.zip:/b.zip//acme-zip.zip:/")).toEqual(["y.txt"]);
    expect(factory.opened).toEqual([
      "media:/a.zip//acme-zip.zip",
      "media:/a.zip//acme-zip.zip:/b.zip//acme-zip.zip",
    ]);
  });

  it("opens each mount once, also for concurrent requests", async () => {
    const id = "media:/a.zip//acme-zip.zip" as RootId;
    await Promise.all([resolver.provider(id), resolver.provider(id), resolver.root(id)]);
    expect(factory.opened).toHaveLength(1);
  });

  it("closes unused mounts after the grace period, inner before outer, and keeps held ones", async () => {
    const inner = "media:/a.zip//acme-zip.zip:/b.zip//acme-zip.zip" as RootId;
    await resolver.provider(inner);
    resolver.acquire(inner, { kind: "job", id: "j1" as JobId });
    clock.advance(5000);
    expect(await resolver.sweep()).toEqual([]);
    resolver.release({ kind: "job", id: "j1" as JobId });
    clock.advance(999);
    expect(await resolver.sweep()).toEqual([]);
    clock.advance(1);
    expect(await resolver.sweep()).toEqual([inner]);
    // The outer archive was in use by the inner one until now, so it gets its own grace period.
    clock.advance(1000);
    expect(await resolver.sweep()).toEqual(["media:/a.zip//acme-zip.zip"]);
    expect(factory.disposed).toEqual([inner, "media:/a.zip//acme-zip.zip"]);
    expect(resolver.mountTable.entries.size).toBe(0);
  });

  it("follows the client's open tabs", async () => {
    const id = "media:/a.zip//acme-zip.zip" as RootId;
    await resolver.provider(id);
    resolver.setClientMounts("c1", [id, "media" as RootId]);
    clock.advance(10_000);
    expect(await resolver.sweep()).toEqual([]);
    resolver.setClientMounts("c1", []);
    clock.advance(1000);
    expect(await resolver.sweep()).toEqual([id]);
  });

  it("closes a held mount and its nested mounts on demand (plugin disabled)", async () => {
    const outer = "media:/a.zip//acme-zip.zip" as RootId;
    const inner = `${outer}:/b.zip//acme-zip.zip` as RootId;
    await resolver.provider(inner);
    resolver.setClientMounts("c1", [inner]);
    expect(await resolver.close(outer)).toEqual([inner, outer]);
    expect(factory.disposed).toEqual([inner, outer]);
  });

  it("reports files that are not archives, unknown sources and missing plugin support", async () => {
    expect((await resolver.provider("media:/notes.txt//acme-zip.zip" as RootId)).ok).toBe(false);
    expect((await resolver.provider("media:/missing.zip//acme-zip.zip" as RootId)).ok).toBe(false);
    const bare = new RootResolver({
      registry: new InMemoryRootRegistry([]),
      clock,
      idleGraceMs: 1,
    });
    const result = await bare.provider("media:/a.zip//acme-zip.zip" as RootId);
    expect(!result.ok && result.error.code).toBe("UNSUPPORTED");
    expect(resolver.mountTable.entries.size).toBe(0);
  });
});
