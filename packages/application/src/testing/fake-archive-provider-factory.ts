import { type DomainError, domainError, err, ok, type Result } from "@fdash-app/domain";
import type { Clock } from "../ports/clock.ts";
import type { MountOpenRequest, PluginVfsProviderFactory } from "../ports/plugin-vfs-provider-factory.ts";
import type { VfsProvider } from "../ports/vfs-provider.ts";
import { InMemoryVfs } from "./in-memory-vfs.ts";
import { decodeUtf8 } from "./utf8.ts";

/**
 * A stand-in for a plugin archive provider. An "archive" is a file whose content is JSON mapping
 * inner paths to file contents (`null` for a directory): `{"/dir": null, "/dir/a.txt": "hi"}`.
 * The source is read through `request.source`, as the real adapter does, so archives nest.
 */
export class FakeArchiveProviderFactory implements PluginVfsProviderFactory {
  readonly #clock: Clock;
  readonly opened: string[] = [];
  readonly disposed: string[] = [];

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  async open(request: MountOpenRequest): Promise<Result<VfsProvider, DomainError>> {
    const data = await request.source.read(request.spec.source);
    if (!data.ok) {
      return data;
    }
    const chunks: Uint8Array[] = [];
    for await (const chunk of data.value) {
      chunks.push(chunk);
    }
    const bytes = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    let tree: unknown;
    try {
      tree = JSON.parse(decodeUtf8(bytes));
    } catch {
      return err(domainError("UNSUPPORTED", "Not an archive"));
    }
    if (typeof tree !== "object" || tree === null) {
      return err(domainError("UNSUPPORTED", "Not an archive"));
    }
    const vfs = new InMemoryVfs({
      rootId: request.root,
      clock: this.#clock,
      capabilities: { writable: false },
    });
    for (const [path, content] of Object.entries(tree)) {
      if (typeof content === "string") {
        vfs.seedFile(path, content);
      } else {
        vfs.seedDir(path);
      }
    }
    this.opened.push(request.root.rootKey);
    const disposed = this.disposed;
    const dispose = vfs.dispose.bind(vfs);
    vfs.dispose = async () => {
      disposed.push(request.root.rootKey);
      await dispose();
    };
    return ok(vfs);
  }
}
