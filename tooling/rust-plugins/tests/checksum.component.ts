import type { VfsPath } from "@fdash-app/plugin-sdk/server";
import { createPluginHarness } from "@fdash-app/plugin-sdk/testing";
import { afterAll, describe, expect, it } from "vitest";
import manifest from "../../../plugins/checksum/manifest.json" with { type: "json" };
import { componentPlugin } from "./component-plugin.ts";
import { endProcesses } from "./server-process.ts";
import { pathJson } from "./support/path-json.ts";

const plugin = componentPlugin("checksum");
afterAll(endProcesses);

const ascii = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));

/** The checksum plugin in the SDK's test harness, with its manifest and the given files. */
const harness = (files = {}) => createPluginHarness(plugin, { manifest, files, chunkSize: 2 });

describe("checksum plugin", () => {
  it("declares in its handshake what its manifest declares", async () => {
    expect(await harness().hello("task")).toEqual({
      apiVersion: "0.6.0",
      requires: manifest.capabilities.requires,
      uses: manifest.capabilities.uses,
    });
  });

  it("starts the hash task for the selection", async () => {
    const h = harness();
    expect(await h.command("checksum.sha256", { selection: [h.path("a"), h.path("b")] })).toEqual({
      tag: "startTask",
      val: { taskId: "hash", input: { paths: [h.path("a"), h.path("b")] }, label: "SHA-256 of 2 files" },
    });
    expect(await h.command("checksum.sha256", { selection: [] })).toMatchObject({ tag: "showMessage" });
  });

  it("hashes the files while they stream and reports name, size and SHA-256", async () => {
    const h = harness({ "a.txt": "abc", "b.bin": new Uint8Array(), "sub/": "" });
    const result = await h.task("hash", {
      paths: ["a.txt", "b.bin", "sub"].map((name) => pathJson(h.path(name))),
    });
    expect(result.report?.rows).toEqual([
      { name: "a.txt", size: 3, sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" },
      { name: "b.bin", size: 0, sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" },
      { name: "sub", size: null, sha256: "(directory, not hashed)" },
    ]);
    expect(h.progress.at(-1)).toEqual({
      phase: "working",
      itemsDone: 2,
      itemsTotal: 3,
      bytesDone: 3,
      bytesTotal: 3,
    });
    // It reads only what it hashes: stats first, then the two files.
    expect(
      h.messages.filter((message) => message.to === "host" && message.method !== "job.progress"),
    ).toEqual([
      { to: "host", method: "files.stat", params: [h.path("a.txt")] },
      { to: "host", method: "files.stat", params: [h.path("b.bin")] },
      { to: "host", method: "files.stat", params: [h.path("sub")] },
      { to: "host", method: "files.read", params: [h.path("a.txt"), undefined, undefined] },
      { to: "host", method: "files.read", params: [h.path("b.bin"), undefined, undefined] },
    ]);
  });

  it("shows a name that is not UTF-8 with its bytes escaped", async () => {
    // The harness matches a segment by its value; this name is the bytes 0xc3 0x28.
    const h = harness({ "wyg=": ascii("x") });
    const bytesPath: VfsPath = { rootId: "test", mounts: [], segments: [{ tag: "bytes", val: "wyg=" }] };
    const result = await h.task("hash", { paths: [pathJson(bytesPath)] });
    expect(result.report?.rows).toMatchObject([{ name: "\\xc3(" }]);
  });

  it("refuses a task without paths", async () => {
    await expect(harness().task("hash", {})).rejects.toMatchObject({ code: "invalidInput" });
  });
});
