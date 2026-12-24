import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PathSegment, PluginModule, VfsPath } from "../../../packages/contracts/src/index.ts";
import javascript from "../../../plugins/archive-zip/src/server.ts";
import {
  caller,
  fakeHost,
  path,
  runtime,
  text,
} from "../../../plugins/archive-zip/src/test-support/fake-host.ts";
import { utf8 } from "../../../plugins/archive-zip/src/zip/test-support/node-apis.ts";
import {
  buildZip,
  extraField,
  noise,
} from "../../../plugins/archive-zip/src/zip/test-support/zip-fixture.ts";
import { endProcesses, processPlugin } from "./process-plugin.ts";

/** Damaged and hostile archives: the plugin in Rust shows, reads, unpacks and refuses the same as the one in JavaScript. */
const COMPONENT = fileURLToPath(
  new URL("../../../.test-tmp/plugin-zip/plugins/archive-zip/dist/server.wasm", import.meta.url),
);
const ROUNDS = 400;
const TEXT = utf8("some text that compresses, some text that compresses. ".repeat(40));

const ARCHIVES: readonly Uint8Array[] = [
  buildZip([
    { name: "docs/" },
    { name: "docs/readme.txt", data: TEXT, method: 8 },
    { name: "docs/readme.txt", data: utf8("twice") },
    { name: "docs", data: utf8("a file and a folder") },
    { name: "../up.txt", data: utf8("x") },
    { name: "/absolute/./a//b.txt", data: utf8("y"), method: 8 },
    { name: "back\\slash.txt", data: utf8("z") },
  ]),
  buildZip(
    [
      { name: Uint8Array.of(0x82, 0xe1, 0x2e, 0x74), data: noise(5000), method: 8, zip64: true },
      { name: Uint8Array.of(0xff, 0xfe, 0x2e, 0x74), data: utf8("invalid"), flags: 0x0800 },
      { name: "time.txt", data: TEXT, method: 8, extra: extraField(0x5455, Uint8Array.of(1, 0, 0, 0, 0x60)) },
      { name: "strange.bin", data: utf8("lzma"), method: 14 },
      { name: "wrong.bin", data: utf8("crc"), crc32: 1 },
    ],
    { zip64End: true, comment: utf8("PK\u0005\u0006 a comment") },
  ),
];

/** Numbers of a fixed sequence, so a failure can be repeated. */
function sequence(seed: number): (below: number) => number {
  let state = seed * 2654435761 + 1;
  return (below) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    return ((state ^ (state >>> 13)) >>> 0) % below;
  };
}

function damaged(round: number): Uint8Array {
  const next = sequence(round);
  const source = ARCHIVES[round % ARCHIVES.length] as Uint8Array;
  const bytes = source.slice(0, next(5) === 0 ? next(source.length) : source.length);
  // Mostly the structures near the end: the central directory and the end records.
  for (let left = next(4); left > 0 && bytes.length > 0; left--) {
    const at = next(3) === 0 ? next(bytes.length) : bytes.length - 1 - next(Math.min(500, bytes.length));
    bytes[at] = [0, 0xff, 1, 0x80, next(256)][next(5)] as number;
  }
  return bytes;
}

type Outcome = { readonly value: unknown } | { readonly code: unknown; readonly message: unknown };
async function outcome(run: () => unknown): Promise<Outcome> {
  try {
    return { value: await run() };
  } catch (error) {
    const { code, message } = error as { code?: unknown; message?: unknown };
    // Damaged data that is also too long has two faults, and the decompressors meet them in another order.
    const fault = /^The entry is corrupt \((invalid compressed data|size mismatch)\)$/;
    return { code, message: String(message).replace(fault, "The entry is corrupt (data or size)") };
  }
}

/** A host whose outputs may fail: every other test ends them well. */
function patientHost() {
  const fake = fakeHost();
  let written: Promise<unknown>[] = [];
  const begin = async (_call: number, target: VfsPath, stream: number) => {
    const name = target.segments.map((segment) => segment.val).join("/");
    const keep = (bytes: Uint8Array) => fake.tree.set(name, bytes);
    written.push(fake.written(stream).then(keep, () => undefined));
    return "write" as const;
  };
  const outputsDone = async () => {
    await Promise.all(written);
    written = [];
  };
  const host = { ...fake.host, outputs: { ...fake.host.outputs, begin } };
  return { ...fake, host, outputsDone };
}

/** Short enough for a readable difference. */
const digest = (bytes: Uint8Array | "dir") =>
  bytes === "dir" ? bytes : `${bytes.length} ${createHash("sha256").update(bytes).digest("hex")}`;

/** Everything a user can see of an archive. */
async function seen(
  fake: ReturnType<typeof patientHost>,
  exports: ReturnType<PluginModule["create"]>,
  zip: Uint8Array,
) {
  const { vfs, operations } = exports;
  if (vfs === undefined || operations === undefined) throw new Error("the plugin is not whole");
  fake.mount(1, zip);
  fake.tree.clear();
  fake.tree.set("text:a.zip", zip);
  const call = { id: 1, caller };
  const result: Record<string, unknown> = {};
  result.open = await outcome(async () => {
    await vfs.open(call, { mount: 1, providerId: "zip", sourceName: text("a.zip"), sourceSize: zip.length });
  });
  const folders: PathSegment[][] = "value" in (result.open as object) ? [[]] : [];
  for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
    const listing = await vfs.listDir(call, 1, folder);
    const name = JSON.stringify(folder);
    result[name] = JSON.parse(JSON.stringify(listing));
    for (const entry of listing.entries) {
      const inside = [...folder, entry.name];
      if (entry.kind === "directory") folders.push(inside);
      else
        result[JSON.stringify(inside)] = await outcome(async () =>
          digest(await fake.written(await vfs.read(call, 1, inside))),
        );
    }
  }
  const unpack = { operationId: "unpack", input: null, outputKind: "directory" } as const;
  result.unpack = await outcome(async () => {
    await operations.run(call, { ...unpack, inputs: [path("a.zip")], outputs: [path("out")] });
  });
  if ("value" in (result.unpack as object)) {
    await fake.outputsDone();
    fake.tree.delete("text:a.zip");
    result.files = [...fake.tree].map(([name, node]) => [name, digest(node)]);
  }
  await vfs.close(call, 1);
  return result;
}

describe("a damaged archive", { timeout: 120_000 }, () => {
  const one = patientHost();
  const other = patientHost();
  const first = javascript.create(one.host, runtime);
  let second: ReturnType<PluginModule["create"]>;
  beforeAll(() => {
    second = processPlugin(COMPONENT).create(other.host, runtime);
  });
  afterAll(endProcesses);

  it("is the same to both plugins", async () => {
    let opened = 0;
    for (let round = 0; round < ROUNDS; round++) {
      const zip = round < ARCHIVES.length ? (ARCHIVES[round] as Uint8Array) : damaged(round);
      const expected = await seen(one, first, zip);
      expect(await seen(other, second, zip), `round ${round}`).toEqual(expected);
      if ("value" in (expected.open as object)) opened++;
    }
    // Neither all refused nor all sound: the rounds reach past the first check.
    expect(opened).toBeGreaterThan(ROUNDS / 4);
    expect(opened).toBeLessThan(ROUNDS);
  });
});
