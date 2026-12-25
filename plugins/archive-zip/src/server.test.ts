import type { PluginModule, VfsPath } from "@fdash-app/plugin-sdk/server";
import { describe, expect, it } from "vitest";
import plugin from "./server.ts";
import { caller, fakeHost, path, runtime, text } from "./test-support/fake-host.ts";
import { readZipIndex } from "./zip/central-directory.ts";
import { utf8 } from "./zip/test-support/node-apis.ts";
import { buildZip, memoryReader, noise } from "./zip/test-support/zip-fixture.ts";

const FLAG_UTF8 = 0x0800;
const big = noise(300_000);

/** Nested folders, an empty folder, a unicode name, a deflated file and an implied folder. */
function sampleZip(): Uint8Array {
  return buildZip([
    { name: "docs/" },
    { name: "docs/readme.txt", data: utf8("hello zip") },
    { name: "docs/deep/data.bin", data: big, method: 8 },
    { name: "empty/" },
    { name: "Žluťoučký kůň.txt", data: utf8("kůň"), flags: FLAG_UTF8 },
    { name: "implied/child.txt", data: utf8("x"), method: 8 },
  ]);
}

async function mounted(zip: Uint8Array, mount = 1) {
  const fake = fakeHost();
  fake.mount(mount, zip);
  const exports = plugin.create(fake.host, runtime);
  const vfs = exports.vfs;
  if (vfs === undefined) throw new Error("the plugin has no provider");
  await vfs.open(
    { id: 1, caller },
    { mount, providerId: "zip", sourceName: text("a.zip"), sourceSize: zip.length },
  );
  const read = async (names: string[], offset?: number, length?: number) =>
    fake.written(await vfs.read({ id: 2, caller }, mount, names.map(text), offset, length));
  return { fake, vfs, read };
}

function operations(exports: ReturnType<PluginModule["create"]>) {
  const ops = exports.operations;
  if (ops === undefined) throw new Error("the plugin has no operations");
  return ops;
}

describe("zip plugin: browsing", () => {
  it("lists folders, implied folders and unicode names", async () => {
    const { vfs } = await mounted(sampleZip());
    const root = await vfs.listDir({ id: 3, caller }, 1, []);
    expect(root.entries.map((entry) => [entry.name.val, entry.kind])).toEqual([
      ["docs", "directory"],
      ["empty", "directory"],
      ["Žluťoučký kůň.txt", "file"],
      ["implied", "directory"],
    ]);
    expect(root.entries.find((entry) => entry.name.val === "empty")?.childCount).toBe(0);
    const docs = await vfs.listDir({ id: 4, caller }, 1, [text("docs")]);
    expect(docs.entries.map((entry) => entry.name.val)).toEqual(["readme.txt", "deep"]);
    expect(await vfs.stat({ id: 5, caller }, 1, [text("docs"), text("readme.txt")])).toMatchObject({
      kind: "file",
      size: 9,
    });
    await expect(vfs.stat({ id: 6, caller }, 1, [text("missing")])).rejects.toMatchObject({
      code: "notFound",
    });
  });

  it("reads files whole and by range, inflating as a stream", async () => {
    const { read } = await mounted(sampleZip());
    expect(new TextDecoder().decode(await read(["docs", "readme.txt"]))).toBe("hello zip");
    expect(await read(["docs", "deep", "data.bin"])).toEqual(big);
    expect(await read(["docs", "deep", "data.bin"], 1000, 10)).toEqual(big.slice(1000, 1010));
    expect(new TextDecoder().decode(await read(["Žluťoučký kůň.txt"]))).toBe("kůň");
  });

  it("opens a zip inside a zip from the bytes read through the outer one", async () => {
    const inner = buildZip([{ name: "inner.txt", data: utf8("nested") }]);
    const outer = buildZip([{ name: "inner.zip", data: inner }]);
    const first = await mounted(outer, 1);
    const innerBytes = await first.read(["inner.zip"]);
    const second = await mounted(innerBytes, 2);
    expect(new TextDecoder().decode(await second.read(["inner.txt"]))).toBe("nested");
  });

  it("refuses a corrupt archive with a clear error", async () => {
    const fake = fakeHost();
    fake.mount(1, utf8("this is not a zip at all"));
    const vfs = plugin.create(fake.host, runtime).vfs;
    await expect(
      vfs?.open(
        { id: 1, caller },
        { mount: 1, providerId: "zip", sourceName: text("bad.zip"), sourceSize: 24 },
      ),
    ).rejects.toMatchObject({ code: "invalidInput" });
    await expect(
      vfs?.open(
        { id: 2, caller },
        { mount: 1, providerId: "zip", sourceName: text("bad.zip"), sourceSize: 24 },
      ),
    ).rejects.toThrow("Not a zip archive");
  });
});

describe("zip plugin: operations", () => {
  it("unpacks every entry below the output folder", async () => {
    const fake = fakeHost({ "a.zip": sampleZip(), out: "dir" });
    await operations(plugin.create(fake.host, runtime)).run(
      { id: 1, caller },
      {
        operationId: "unpack",
        input: null,
        inputs: [path("a.zip")],
        outputs: [path("out")],
        outputKind: "directory",
      },
    );
    await fake.outputsDone();
    expect(new TextDecoder().decode(fake.file("out", "docs", "readme.txt") as Uint8Array)).toBe("hello zip");
    expect(fake.file("out", "docs", "deep", "data.bin")).toEqual(big);
    expect(fake.file("out", "empty")).toBe("dir");
    expect(fake.file("out", "implied", "child.txt")).toEqual(utf8("x"));
    expect(fake.progress[0]).toMatchObject({ itemsTotal: 4, bytesTotal: 9 + big.length + 5 + 1 });
  });

  it("refuses an encrypted archive before writing anything", async () => {
    const fake = fakeHost({
      "secret.zip": buildZip([{ name: "a.txt", data: utf8("x"), flags: 1 }]),
      out: "dir",
    });
    await expect(
      operations(plugin.create(fake.host, runtime)).run(
        { id: 1, caller },
        {
          operationId: "unpack",
          input: null,
          inputs: [path("secret.zip")],
          outputs: [path("out")],
          outputKind: "directory",
        },
      ),
    ).rejects.toMatchObject({ code: "unsupported", message: "Encrypted zip archives are not supported" });
    expect(fake.file("out", "a.txt")).toBeUndefined();
  });

  it("names the compression method it cannot read before writing anything", async () => {
    const fake = fakeHost({
      "strange.zip": buildZip([{ name: "a.txt" }, { name: "b/c.txt", data: utf8("x"), method: 14 }]),
      out: "dir",
    });
    await expect(
      operations(plugin.create(fake.host, runtime)).run(
        { id: 1, caller },
        {
          operationId: "unpack",
          input: null,
          inputs: [path("strange.zip")],
          outputs: [path("out")],
          outputKind: "directory",
        },
      ),
    ).rejects.toMatchObject({ code: "unsupported", message: "Compression method 14 is not supported" });
    expect(fake.file("out", "a.txt")).toBeUndefined();
  });

  it("packs files and folders into a new archive that reads back", async () => {
    const fake = fakeHost({
      "one.txt": utf8("first"),
      "photo.JPG": big,
      folder: "dir",
      "folder/two.bin": big,
      "folder/empty": "dir",
    });
    await operations(plugin.create(fake.host, runtime)).run(
      { id: 1, caller },
      {
        operationId: "pack",
        input: null,
        inputs: [path("one.txt"), path("photo.JPG"), path("folder")],
        outputs: [path("new.zip")],
        outputKind: "file",
      },
    );
    await fake.outputsDone();
    const archive = fake.file("new.zip");
    if (!(archive instanceof Uint8Array)) throw new Error("no archive written");
    const index = await readZipIndex(memoryReader(archive).read, archive.length);
    expect(index.entries.map((entry) => entry.segments.map((segment) => segment.val).join("/"))).toEqual([
      "one.txt",
      "photo.JPG",
      "folder",
      "folder/two.bin",
      "folder/empty",
    ]);
    // Already compressed formats are stored (method 0), the rest deflated (method 8).
    expect(index.entries.filter((entry) => !entry.isDirectory).map((entry) => entry.method)).toEqual([
      8, 0, 8,
    ]);
    const reopened = await mounted(archive, 3);
    expect(await reopened.read(["folder", "two.bin"])).toEqual(big);
    expect(await reopened.read(["photo.JPG"])).toEqual(big);
  });
});

describe("zip plugin: commands", () => {
  const request = (
    commandId: string,
    selection: VfsPath[],
    cwd?: VfsPath,
    formValues?: { name: string },
  ) => ({
    commandId,
    selection,
    layout: "dual",
    pointer: "fine",
    ...(cwd === undefined ? {} : { cwd }),
    ...(formValues === undefined ? {} : { formValues }),
  });
  const invoke = (commandId: string, selection: VfsPath[], cwd?: VfsPath, formValues?: { name: string }) =>
    plugin
      .create(fakeHost().host, runtime)
      .commands?.invoke({ id: 1, caller }, request(commandId, selection, cwd, formValues));

  it("unpacks the selected archives here or into folders named after them", async () => {
    const here = await invoke("archive-zip.unpack-here", [path("w", "a.zip"), path("w", "b.txt")], path("w"));
    expect(here).toMatchObject({
      tag: "submitPlan",
      val: {
        operations: [
          { val: { operationId: "unpack", inputs: [path("w", "a.zip")], declaredOutputs: [path("w")] } },
        ],
      },
    });
    const folder = await invoke("archive-zip.unpack-to-folder", [path("w", "Photos.ZIP")], path("w"));
    expect(folder).toMatchObject({
      val: { operations: [{ val: { declaredOutputs: [path("w", "Photos")] } }] },
    });
    expect(await invoke("archive-zip.unpack-here", [path("w", "b.txt")], path("w"))).toMatchObject({
      tag: "showMessage",
    });
  });

  it("Unpack creates a job waiting for Start that unpacks into a folder named after each archive", async () => {
    const one = await invoke("archive-zip.unpack", [path("in", "backup.zip"), path("in", "notes.txt")]);
    expect(one).toEqual({
      tag: "createDraft",
      val: {
        title: "Unpack backup.zip",
        conflictPolicy: "skip",
        operations: [
          {
            operationId: "unpack",
            input: null,
            inputs: [path("in", "backup.zip")],
            declaredOutputs: [{ segments: [text("backup")] }],
          },
        ],
      },
    });
    const two = await invoke("archive-zip.unpack", [path("in", "a.zip"), path("in", "B.ZIP")], path("in"));
    expect(two).toMatchObject({
      val: {
        title: "Unpack 2 archives",
        operations: [
          { declaredOutputs: [{ segments: [text("a")] }] },
          { declaredOutputs: [{ segments: [text("B")] }] },
        ],
      },
    });
    expect(await invoke("archive-zip.unpack", [path("in", "notes.txt")])).toMatchObject({
      tag: "showMessage",
    });
  });

  it("asks for the archive's name, suggested after the single item or the folder", async () => {
    const single = await invoke("archive-zip.pack", [path("w", "report.txt")], path("w"));
    expect(single).toMatchObject({
      tag: "openForm",
      val: {
        title: "Pack into zip",
        initialValues: { name: "report.txt.zip" },
        submitCommand: "archive-zip.pack",
      },
    });
    const many = await invoke("archive-zip.pack", [path("w", "a"), path("w", "b")], path("w"));
    expect(many).toMatchObject({ val: { initialValues: { name: "w.zip" } } });
    const inArchive: VfsPath = {
      ...path("x"),
      mounts: [{ source: [text("a.zip")], providerId: "archive-zip.zip" }],
    };
    expect(await invoke("archive-zip.pack", [path("w", "a")], inArchive)).toMatchObject({
      tag: "showMessage",
    });
  });

  it("packs into the archive named in the form, adding .zip when it is missing", async () => {
    const named = await invoke("archive-zip.pack", [path("w", "a"), path("w", "b")], path("w"), {
      name: "Bundle",
    });
    expect(named).toMatchObject({
      tag: "submitPlan",
      val: { operations: [{ val: { operationId: "pack", declaredOutputs: [path("w", "Bundle.zip")] } }] },
    });
    const kept = await invoke("archive-zip.pack", [path("w", "a")], path("w"), { name: "x.ZIP" });
    expect(kept).toMatchObject({ val: { operations: [{ val: { declaredOutputs: [path("w", "x.ZIP")] } }] } });
    for (const name of ["a/b", "..", ""]) {
      expect(await invoke("archive-zip.pack", [path("w", "a")], path("w"), { name })).toMatchObject({
        tag: "showMessage",
        val: { level: "error" },
      });
    }
  });

  it("Unpack to asks for a folder, then unpacks one archive into it and several below it", async () => {
    const asked = await invoke("archive-zip.unpack-to", [path("w", "Photos.ZIP")], path("w"));
    expect(asked).toMatchObject({
      tag: "openForm",
      val: { title: "Unpack to", initialValues: { name: "Photos" } },
    });
    const one = await invoke("archive-zip.unpack-to", [path("w", "Photos.ZIP")], path("w"), { name: "out" });
    expect(one).toMatchObject({
      tag: "submitPlan",
      val: {
        operations: [{ val: { inputs: [path("w", "Photos.ZIP")], declaredOutputs: [path("w", "out")] } }],
      },
    });
    const two = await invoke("archive-zip.unpack-to", [path("w", "a.zip"), path("w", "b.zip")], path("w"), {
      name: "out",
    });
    expect(two).toMatchObject({
      val: {
        operations: [
          { val: { declaredOutputs: [path("w", "out", "a")] } },
          { val: { declaredOutputs: [path("w", "out", "b")] } },
        ],
      },
    });
    expect(await invoke("archive-zip.unpack-to", [path("w", "notes.txt")], path("w"))).toMatchObject({
      tag: "showMessage",
    });
  });
});
