import { type Entry, PLUGIN_API_VERSION, type PluginModule, type VfsPath } from "@fdash/plugin-sdk/server";
import { describe, expect, it } from "vitest";
import { pathJson } from "./paths.ts";
import plugin from "./server.ts";

const path = (...names: string[]): VfsPath => ({
  rootId: "media",
  mounts: [],
  segments: names.map((val) => ({ tag: "text", val })),
});
const ascii = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));
const caller = { userId: "owner", displayName: "Owner" };

/** The host imports a task sees, over an in-memory folder; unused imports fail the test. */
function fakeHost(files: Readonly<Record<string, Uint8Array | "dir">>) {
  const progress: unknown[] = [];
  const streams = new Map<number, Uint8Array[]>();
  let nextStream = 1;
  const lookup = (p: VfsPath) => {
    const key = p.segments.map((segment) => segment.val).join("/");
    const file = files[key];
    if (file === undefined) throw Object.assign(new Error("Not found"), { code: "notFound" });
    return file;
  };
  const unused = () => {
    throw new Error("not used by the checksum plugin");
  };
  const host = {
    log: { write: () => undefined },
    kv: { get: unused, set: unused, delete: unused, list: unused },
    settings: { get: unused },
    source: { read: unused },
    files: {
      stat: async (_call: number, p: VfsPath): Promise<Entry> => {
        const file = lookup(p);
        return file === "dir"
          ? { name: { tag: "text", val: "d" }, kind: "directory" }
          : { name: { tag: "text", val: "f" }, kind: "file", size: file.length };
      },
      listDir: unused,
      read: async (_call: number, p: VfsPath) => {
        const file = lookup(p);
        if (file === "dir") throw new Error("a folder");
        const id = nextStream;
        nextStream += 1;
        // Two chunks per file, as a stream would deliver them.
        streams.set(id, [file.subarray(0, 2), file.subarray(2)]);
        return id;
      },
    },
    outputs: { mkdir: unused, begin: unused },
    job: { progress: (_call: number, update: unknown) => void progress.push(update), ask: unused },
    http: { fetch: unused },
    bytes: {
      read: async (stream: number) => streams.get(stream)?.shift() ?? new Uint8Array(),
      cancel: () => undefined,
    },
  };
  return { host: host as unknown as Parameters<PluginModule["create"]>[0], progress };
}

const runtime = { signal: () => ({ aborted: false, onAbort: () => undefined }) };

describe("checksum plugin", () => {
  it("declares what it needs in its handshake", async () => {
    const exports = plugin.create(fakeHost({}).host, runtime);
    expect(
      await exports.lifecycle.hello({
        hostVersion: "t",
        sdkVersions: [PLUGIN_API_VERSION],
        capabilities: [],
        context: "host",
        pluginId: "checksum",
      }),
    ).toEqual({
      // The SDK version it was built with.
      sdkVersion: PLUGIN_API_VERSION,
      requires: ["commands", "tasks", "files.read", "job.progress"],
      uses: [],
    });
  });

  it("starts the hash task for the selection", async () => {
    const exports = plugin.create(fakeHost({}).host, runtime);
    const request = { commandId: "checksum.sha256", layout: "dual", pointer: "fine" };
    expect(
      await exports.commands!.invoke({ id: 1, caller }, { ...request, selection: [path("a"), path("b")] }),
    ).toEqual({
      tag: "startTask",
      val: { taskId: "hash", input: { paths: [path("a"), path("b")] }, label: "SHA-256 of 2 files" },
    });
    expect(await exports.commands!.invoke({ id: 2, caller }, { ...request, selection: [] })).toMatchObject({
      tag: "showMessage",
    });
  });

  it("hashes the files while they stream and reports name, size and SHA-256", async () => {
    const { host, progress } = fakeHost({ "a.txt": ascii("abc"), "b.bin": new Uint8Array(), sub: "dir" });
    const exports = plugin.create(host, runtime);
    const result = await exports.tasks!.run(
      { id: 3, caller },
      { taskId: "hash", input: { paths: [path("a.txt"), path("b.bin"), path("sub")].map(pathJson) } },
    );
    expect(result.report?.rows).toEqual([
      { name: "a.txt", size: 3, sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" },
      { name: "b.bin", size: 0, sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" },
      { name: "sub", size: null, sha256: "(directory, not hashed)" },
    ]);
    expect(progress.at(-1)).toEqual({
      phase: "working",
      itemsDone: 2,
      itemsTotal: 3,
      bytesDone: 3,
      bytesTotal: 3,
    });
  });

  it("shows a name that is not UTF-8 with its bytes escaped", async () => {
    // The fake host keys files by segment value; this name is the bytes 0xc3 0x28.
    const { host } = fakeHost({ "wyg=": ascii("x") });
    const bytesPath: VfsPath = { rootId: "media", mounts: [], segments: [{ tag: "bytes", val: "wyg=" }] };
    const result = await plugin
      .create(host, runtime)
      .tasks!.run({ id: 4, caller }, { taskId: "hash", input: { paths: [pathJson(bytesPath)] } });
    expect(result.report?.rows).toMatchObject([{ name: "\\xc3(" }]);
  });

  it("refuses a task without paths", async () => {
    const exports = plugin.create(fakeHost({}).host, runtime);
    await expect(exports.tasks!.run({ id: 5, caller }, { taskId: "hash", input: {} })).rejects.toMatchObject({
      code: "invalidInput",
    });
  });
});
