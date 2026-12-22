import {
  type DomainError,
  domainError,
  type EntryName,
  err,
  ok,
  type ProviderId,
  type Result,
  type RootId,
  unwrap,
  type VfsPath,
} from "@fdash-app/domain";
import { beforeEach, describe, expect, it } from "vitest";
import type { VfsProviderDeclaration } from "../plugins.ts";
import type { PluginGuestCall, PluginGuestResults } from "../ports/plugin-host-pool.ts";
import type { ByteSource } from "../ports/vfs-provider.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import { testPath as p } from "../testing/test-path.ts";
import { decodeUtf8, encodeUtf8 } from "../testing/utf8.ts";
import { MOUNT_CLOSED_REASON, type MountSource } from "./mount-calls.ts";
import { type MountHostCalls, PluginMountFactory } from "./plugin-mount-factory.ts";
import { RootResolver } from "./root-resolver.ts";

const zip = "acme.zip" as ProviderId;
const declaration: VfsProviderDeclaration = {
  providerId: zip,
  pluginId: "acme",
  label: "Zip",
  extensions: [".zip"],
  signatures: [],
};

async function bytesOf(source: ByteSource): Promise<string> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of source) chunks.push(chunk);
  return chunks.map((chunk) => decodeUtf8(chunk)).join("");
}

async function* bytes(text: string): ByteSource {
  yield encodeUtf8(text);
}

/**
 * A plugin host whose "zip" provider reads archives that are JSON maps of names to contents
 * through `source.read`, as the real plugin reads its source. `restart()` forgets open mounts.
 */
class FakeHosts implements MountHostCalls {
  readonly #mounts = new Map<number, Record<string, string>>();
  readonly methods: string[] = [];
  leases = 0;

  restart(): void {
    this.#mounts.clear();
  }

  async call<C extends PluginGuestCall>(
    _pluginId: string,
    call: C,
  ): Promise<Result<PluginGuestResults[C["method"]], DomainError>> {
    this.methods.push(call.method);
    return (await this.#answer(call)) as Result<PluginGuestResults[C["method"]], DomainError>;
  }

  lease(): () => void {
    this.leases += 1;
    let released = false;
    return () => {
      if (!released) this.leases -= 1;
      released = true;
    };
  }

  async #answer(call: PluginGuestCall): Promise<Result<unknown, DomainError>> {
    if (call.method === "vfs.open") return this.#open(call.mount.id, call.mount.source, call.sourceSize);
    if (!("mount" in call)) return err(domainError("UNSUPPORTED", "no"));
    const tree = this.#mounts.get(call.mount.id);
    if (call.method === "vfs.close") {
      this.#mounts.delete(call.mount.id);
      return ok(undefined);
    }
    if (tree === undefined) {
      return err(domainError("PLUGIN_ERROR", "closed", { pluginId: "acme", reason: MOUNT_CLOSED_REASON }));
    }
    switch (call.method) {
      case "vfs.listDir":
        return ok({
          entries: Object.entries(tree).map(([name, content]) => ({
            name: name as EntryName,
            kind: "file" as const,
            size: content.length,
          })),
        });
      case "vfs.stat":
        return ok({ name: call.path.at(-1) as EntryName, kind: "file" });
      case "vfs.read": {
        const content = tree[call.path.join("/")];
        return content === undefined ? err(domainError("NOT_FOUND", "missing")) : ok(bytes(content));
      }
      default:
        return err(domainError("UNSUPPORTED", "no"));
    }
  }

  async #open(id: number, source: MountSource, size: number): Promise<Result<undefined, DomainError>> {
    const data = await source.read(0, size);
    if (!data.ok) return data;
    try {
      this.#mounts.set(id, JSON.parse(await bytesOf(data.value)) as Record<string, string>);
      return ok(undefined);
    } catch {
      return err(
        domainError("PLUGIN_ERROR", "Not a zip archive", { pluginId: "acme", reason: "invalidInput" }),
      );
    }
  }
}

describe("PluginMountFactory", () => {
  let clock: FakeClock;
  let media: InMemoryVfs;
  let hosts: FakeHosts;
  let changed: VfsPath[];
  let resolver: RootResolver;
  let enabled: VfsProviderDeclaration[];

  beforeEach(() => {
    clock = new FakeClock();
    media = new InMemoryVfs({ rootId: "media" as RootId, clock })
      .seedFile("/a.zip", JSON.stringify({ "x.txt": "inside", "y.txt": "why" }))
      .seedFile("/bad.zip", "garbage");
    hosts = new FakeHosts();
    changed = [];
    enabled = [declaration];
    const roots = new InMemoryRootRegistry([media]);
    resolver = new RootResolver({
      registry: roots,
      factory: new PluginMountFactory({
        plugins: { vfsProviders: async () => ok(enabled) },
        hosts,
        roots,
        caller: { id: "owner" as never, displayName: "Owner" },
        onSourceChanged: async (root) => {
          changed.push(root);
          await resolver.close(root);
        },
      }),
      clock,
      idleGraceMs: 1000,
    });
  });

  const root = () => p("/media/a.zip//acme.zip:/");
  const list = async (path = root()) => {
    const provider = unwrap(await resolver.provider(path));
    return provider.list(path);
  };

  it("browses and reads an archive through the plugin, read-only", async () => {
    const provider = unwrap(await resolver.provider(root()));
    expect(provider.capabilities().writable).toBe(false);
    expect(unwrap(await list()).entries.map((entry) => entry.name)).toEqual(["x.txt", "y.txt"]);
    const content = unwrap(await provider.read(p("/media/a.zip//acme.zip:/x.txt")));
    expect(hosts.leases).toBe(1);
    expect(await bytesOf(content)).toBe("inside");
    expect(hosts.leases).toBe(0);
    const write = await provider.mkdir(p("/media/a.zip//acme.zip:/new"));
    expect(write.ok ? undefined : write.error.code).toBe("ROOT_READ_ONLY");
  });

  it("opens the mount again when the plugin host was restarted", async () => {
    unwrap(await list());
    hosts.restart();
    expect(unwrap(await list()).entries).toHaveLength(2);
    expect(hosts.methods.filter((method) => method === "vfs.open")).toHaveLength(2);
  });

  it("closes the mount when the archive changed and says why", async () => {
    unwrap(await list());
    clock.advance(1000);
    media.seedFile("/a.zip", JSON.stringify({ "z.txt": "new" }));
    const stale = await list();
    expect(stale.ok ? undefined : stale.error.details?.reason).toBe("sourceChanged");
    expect(changed.map((path) => path.rootKey)).toEqual([root().rootKey]);
    expect(unwrap(await list()).entries.map((entry) => entry.name)).toEqual(["z.txt"]);
  });

  it("refuses a file the plugin cannot open and a provider no enabled plugin has", async () => {
    const bad = await resolver.provider(p("/media/bad.zip//acme.zip:/"));
    expect(bad.ok ? undefined : bad.error.code).toBe("UNSUPPORTED");
    enabled = [];
    const none = await resolver.provider(root());
    expect(none.ok ? undefined : none.error.code).toBe("NOT_FOUND");
  });
});
