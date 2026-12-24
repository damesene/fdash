import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PluginModule } from "../../../packages/contracts/src/index.ts";
import javascript from "../../../plugins/archive-zip/src/server.ts";
import { caller, fakeHost, runtime, text } from "../../../plugins/archive-zip/src/test-support/fake-host.ts";
import { buildZip, concat, noise } from "../../../plugins/archive-zip/src/zip/test-support/zip-fixture.ts";
import { boundedStreams, fail } from "./bounded-streams.ts";
import { endProcesses, processPlugin } from "./process-plugin.ts";

/**
 * What an archive needs while one of its files is being read (ADR-0042): streams longer than every
 * buffer, an archive inside an archive (the plugin reads through itself) and other calls.
 */
const COMPONENT = fileURLToPath(
  new URL("../../../.test-tmp/plugin-zip/plugins/archive-zip/dist/server.wasm", import.meta.url),
);
const MIB = 1 << 20;

describe.each([
  ["JavaScript", javascript],
  ["wasmtime", processPlugin(COMPONENT)],
] as const)("the zip plugin in %s", { timeout: 30_000 }, (_name, plugin: PluginModule) => {
  const large = noise(32 * MIB);
  const inner = buildZip([{ name: "large.bin", data: large }]);
  const outer = buildZip([
    { name: "inner.zip", data: inner },
    { name: "packed.bin", data: large.slice(0, 8 * MIB), method: 8 },
  ]);
  const bytes = boundedStreams();
  let vfs: NonNullable<ReturnType<PluginModule["create"]>["vfs"]>;
  const call = { id: 1, caller };

  /** Mount 1 is the outer archive, mount 2 the inner one, read through mount 1. */
  const source = {
    read: async (_call: number, mount: number, offset: number, length: number) => {
      if (mount === 2) return vfs.read(call, 1, [text("inner.zip")], offset, length);
      const stream = await bytes.open();
      void (async () => {
        for (let at = offset; at < offset + length; at += 65_536)
          await bytes.write(stream, outer.subarray(at, Math.min(at + 65_536, offset + length)));
        await bytes.finish(stream);
      })();
      return stream;
    },
  };
  const read = async (stream: number) => {
    const chunks: Uint8Array[] = [];
    for (;;) {
      const chunk = await bytes.read(stream);
      if (chunk.length === 0) return concat(...chunks);
      chunks.push(chunk);
    }
  };
  const same = (one: Uint8Array, other: Uint8Array) => Buffer.compare(one, other) === 0;
  const open = (mount: number, sourceName: string, sourceSize: number) =>
    vfs.open(call, { mount, providerId: "zip", sourceName: text(sourceName), sourceSize });

  beforeEach(async () => {
    const host = { ...fakeHost().host, bytes, source } as Parameters<PluginModule["create"]>[0];
    vfs = plugin.create(host, runtime).vfs ?? fail("the plugin has no provider");
    await open(1, "outer.zip", outer.length);
  });
  afterAll(endProcesses);

  it("reads a file larger than every buffer", async () => {
    expect(same(await read(await vfs.read(call, 1, [text("inner.zip")])), inner)).toBe(true);
    const packed = await read(await vfs.read(call, 1, [text("packed.bin")]));
    expect(same(packed, large.subarray(0, 8 * MIB))).toBe(true);
  });

  it("opens an archive inside an archive and reads from it", async () => {
    await open(2, "inner.zip", inner.length);
    expect(same(await read(await vfs.read(call, 2, [text("large.bin")])), large)).toBe(true);
  });

  it("lists and reads while the reader of a file waits", async () => {
    const waiting = await vfs.read(call, 1, [text("inner.zip")]);
    await bytes.read(waiting);
    const listing = await vfs.listDir(call, 1, []);
    expect(listing.entries.map((entry) => entry.name.val)).toEqual(["inner.zip", "packed.bin"]);
    const part = await read(await vfs.read(call, 1, [text("packed.bin")], 5 * MIB, 100));
    expect(same(part, large.subarray(5 * MIB, 5 * MIB + 100))).toBe(true);
    expect((await read(waiting)).length).toBeGreaterThan(31 * MIB);
  });
});
