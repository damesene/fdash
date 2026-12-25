import type { PluginModule } from "@fdash-app/plugin-sdk/server";
import { afterAll, describe, expect, it } from "vitest";
import {
  caller,
  fakeHost,
  path,
  runtime,
  text,
} from "../../../plugins/archive-zip/src/test-support/fake-host.ts";
import { componentPlugin } from "./component-plugin.ts";
import { endProcesses } from "./server-process.ts";

/** Archives of many entries, honest and made to exhaust the memory of the plugin (ADR-0042). */
const MILLION = 1_000_000;
const TOO_MANY = { code: "invalidInput", message: expect.stringContaining("too many entries") as string };

/**
 * An archive of nothing but a central directory: every entry is an empty file, or a folder when it
 * ends with `/`. `method`: how the last one claims to be compressed.
 */
function listOnly(count: number, nameOf: (index: number) => string, method = 0): Uint8Array {
  const names = Array.from({ length: count }, (_, index) => Buffer.from(nameOf(index)));
  const size = names.reduce((sum, name) => sum + 46 + name.length, 0);
  const zip = Buffer.alloc(size + 56 + 20 + 22);
  let at = 0;
  for (const name of names) {
    zip.writeUInt32LE(0x02014b50, at);
    zip.writeUInt16LE(name === names.at(-1) ? method : 0, at + 10);
    zip.writeUInt16LE(name.length, at + 28);
    name.copy(zip, at + 46);
    at += 46 + name.length;
  }
  zip.writeUInt32LE(0x06064b50, at);
  for (const [field, value] of [24, 32].map((offset) => [offset, count] as const).concat([[40, size]]))
    zip.writeBigUInt64LE(BigInt(value), at + field);
  zip.writeUInt32LE(0x07064b50, at + 56);
  zip.writeBigUInt64LE(BigInt(at), at + 64);
  zip.writeUInt32LE(0x06054b50, at + 76);
  zip.writeUInt32LE(0xffffffff, at + 88);
  zip.writeUInt32LE(0xffffffff, at + 92);
  return zip;
}

function start(archives: readonly Uint8Array[]) {
  const fake = fakeHost();
  for (const [mount, zip] of archives.entries()) fake.mount(mount, zip);
  const [first] = archives;
  if (first !== undefined) fake.tree.set("text:a.zip", first);
  const plugin: PluginModule = componentPlugin("archive-zip");
  const { vfs, operations } = plugin.create(fake.host, runtime);
  if (vfs === undefined || operations === undefined) throw new Error("the plugin is not whole");
  const call = { id: 1, caller };
  const unpack = { operationId: "unpack", input: null, outputKind: "directory" } as const;
  return {
    open: (mount: number) =>
      vfs.open(call, {
        mount,
        providerId: "zip",
        sourceName: text("a.zip"),
        sourceSize: archives[mount]?.length ?? 0,
      }),
    list: (mount: number) => vfs.listDir(call, mount, []),
    close: (mount: number) => vfs.close(call, mount),
    unpack: () => operations.run(call, { ...unpack, inputs: [path("a.zip")], outputs: [path("out")] }),
  };
}

/** `count` times 998 folders in each other, about 0.4 MB of memory for 2 kB of archive. */
const chains = (count: number) => listOnly(count, (index) => `${index}/${"a/".repeat(998)}`);

describe("the zip plugin", { timeout: 120_000 }, () => {
  it("opens an archive of a million files and refuses to unpack it for the last one's method", async () => {
    const names = (index: number) => `folder ${index % 1000}/some file name of ${index}.jpeg`;
    const plugin = start([listOnly(MILLION, names, 14)]);
    await plugin.open(0);
    const { entries } = await plugin.list(0);
    expect(entries.map((entry) => entry.childCount)).toEqual(Array.from({ length: 1000 }, () => 1000));
    await plugin.close(0);
    const message = "Compression method 14 is not supported";
    await expect(plugin.unpack()).rejects.toMatchObject({ code: "unsupported", message });
  });

  it("refuses an archive with more folders than it can hold, and works on", async () => {
    const plugin = start([chains(3000), listOnly(1, () => "a.txt")]);
    for (let round = 0; round < 3; round++) await expect(plugin.open(0)).rejects.toMatchObject(TOO_MANY);
    await expect(plugin.unpack()).rejects.toMatchObject(TOO_MANY);
    await plugin.open(1);
    expect((await plugin.list(1)).entries).toHaveLength(1);
  });

  it("counts the entries of all open archives", async () => {
    const plugin = start([chains(600), chains(600)]);
    await plugin.open(0);
    await expect(plugin.open(1)).rejects.toMatchObject(TOO_MANY);
    await plugin.close(0);
    await plugin.open(1);
  });

  it("leaves out names of too many folders and names that are too long", async () => {
    const names = [
      "a/".repeat(32_000),
      "a/".repeat(1001),
      "b/".repeat(1000),
      "c".repeat(4097),
      "d".repeat(4096),
    ];
    const plugin = start([listOnly(names.length, (index) => names[index] ?? "")]);
    await plugin.open(0);
    const { entries } = await plugin.list(0);
    expect(entries.map((entry) => entry.name.val)).toEqual(["b", "d".repeat(4096)]);
  });
});

afterAll(endProcesses);
