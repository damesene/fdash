import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import type { PluginModule, VfsPath } from "../../../packages/contracts/src/index.ts";
import {
  caller,
  fakeHost,
  path,
  runtime,
  text,
} from "../../../plugins/archive-zip/src/test-support/fake-host.ts";
import { boundedStreams, fail } from "./bounded-streams.ts";
import { endProcesses, processPlugin } from "./process-plugin.ts";

/** The memory of the component does not grow with a file: it packs, reads and unpacks one of 600 MiB in 6 MiB. */
const COMPONENT = fileURLToPath(
  new URL("../../../.test-tmp/plugin-zip/plugins/archive-zip/dist/server.wasm", import.meta.url),
);
const MIB = 1 << 20;
const MEMORY_MIB = 6;
const SIZE = 600 * MIB;
/** Text compresses, so the archive stays small enough to be kept here. */
const PIECE = new Uint8Array(MIB).map((_, at) => (at * at) % 251);

describe("the zip plugin", { timeout: 240_000 }, () => {
  afterAll(endProcesses);

  it(`works in ${MEMORY_MIB} MiB of memory`, async () => {
    const bytes = boundedStreams();
    const outputs = new Map<string, Promise<number>>();
    let archive = new Uint8Array();

    /** The number of bytes, each compared with the file's. */
    const compare = async (stream: number) => {
      let at = 0;
      for (;;) {
        const chunk = await bytes.read(stream);
        if (chunk.length === 0) return at;
        for (let done = 0; done < chunk.length; ) {
          const inside = (at + done) % MIB;
          const length = Math.min(MIB - inside, chunk.length - done);
          if (
            Buffer.compare(chunk.subarray(done, done + length), PIECE.subarray(inside, inside + length)) !== 0
          )
            fail(`other bytes near ${at + done}`);
          done += length;
        }
        at += chunk.length;
      }
    };
    const keep = async (stream: number) => {
      const chunks: Uint8Array[] = [];
      for (let chunk = await bytes.read(stream); chunk.length > 0; chunk = await bytes.read(stream))
        chunks.push(chunk);
      archive = new Uint8Array(Buffer.concat(chunks));
      return archive.length;
    };
    const give = async (offset: number, end: number, piece: (at: number) => Uint8Array) => {
      const stream = await bytes.open();
      void (async () => {
        for (let at = offset; at < end; ) {
          const chunk = piece(at).subarray(0, end - at);
          await bytes.write(stream, chunk);
          at += chunk.length;
        }
        await bytes.finish(stream);
      })();
      return stream;
    };
    const ofArchive = (offset: number, length: number) =>
      give(offset, Math.min(archive.length, offset + length), (at) => archive.subarray(at, at + 65_536));
    const nameOf = (target: VfsPath) => target.segments.map((segment) => segment.val).join("/");
    const host = {
      ...fakeHost().host,
      bytes,
      source: {
        read: (_call: number, _mount: number, offset: number, length: number) => ofArchive(offset, length),
      },
      files: {
        stat: async (_call: number, target: VfsPath) => ({
          name: target.segments.at(-1),
          kind: "file",
          size: nameOf(target) === "large.txt" ? SIZE : archive.length,
          mtimeMs: 0,
        }),
        read: (_call: number, target: VfsPath, offset = 0, length = SIZE) =>
          nameOf(target) === "large.txt"
            ? give(offset, Math.min(SIZE, offset + length), (at) => PIECE.subarray(at % MIB))
            : ofArchive(offset, length),
      },
      outputs: {
        mkdir: async () => undefined,
        begin: async (_call: number, target: VfsPath, stream: number) => {
          outputs.set(nameOf(target), nameOf(target) === "new.zip" ? keep(stream) : compare(stream));
          return "write";
        },
      },
    } as unknown as Parameters<PluginModule["create"]>[0];

    const { operations, vfs } = processPlugin(COMPONENT, MEMORY_MIB).create(host, runtime);
    if (operations === undefined || vfs === undefined) fail("the plugin is not whole");
    const call = { id: 1, caller };
    const pack = { operationId: "pack", input: null, outputKind: "file" } as const;
    await operations.run(call, { ...pack, inputs: [path("large.txt")], outputs: [path("new.zip")] });
    expect(await outputs.get("new.zip")).toBeLessThan(SIZE / 10);

    await vfs.open(call, {
      mount: 1,
      providerId: "zip",
      sourceName: text("new.zip"),
      sourceSize: archive.length,
    });
    expect(await compare(await vfs.read(call, 1, [text("large.txt")]))).toBe(SIZE);

    const unpack = { operationId: "unpack", input: null, outputKind: "directory" } as const;
    await operations.run(call, { ...unpack, inputs: [path("new.zip")], outputs: [path("out")] });
    expect(await outputs.get("out/large.txt")).toBe(SIZE);
  });
});
