import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  DirectoryListingSchema,
  formatPathText,
  PlanSchema,
  RootSchema,
  routes,
  type VfsPathDto,
} from "@fdash-app/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { EventClient } from "../harness/events.ts";
import { carryOut, copyInto, runCommand } from "../harness/plugins.ts";
import { change, inMedia, refusal, stopped, submit } from "../harness/requests.ts";

describe("a file opened as a folder", { timeout: 60_000 }, () => {
  const core = useTestedCore({ plugins: true, settings: { plugins: { callTimeoutSeconds: 2 } } });
  const file = (...path: string[]) => join(core().media, ...path);
  const archive = (name: string, files: Readonly<Record<string, string>>) =>
    writeFile(file(name), JSON.stringify(files));
  const open = (name: string) => change(core(), "POST", "/mounts", { source: inMedia(name) });
  const list = (path: VfsPathDto) =>
    core().request(`/fs/list?path=${encodeURIComponent(formatPathText(path))}`);

  async function rootOf(name: string) {
    const response = await open(name);
    const text = await response.text();
    expect(response.status, text).toBe(200);
    return RootSchema.parse((JSON.parse(text) as { root: unknown }).root);
  }

  async function namesIn(path: VfsPathDto): Promise<string[]> {
    const response = await list(path);
    expect(response.status).toBe(200);
    const { entries } = DirectoryListingSchema.parse(await response.json());
    return entries.map((entry) => entry.displayName);
  }

  beforeAll(async () => {
    await archive("a.arc", { "x.txt": "inside x", "y.txt": "why" });
    await archive("crash.arc", { __crash: "" });
    await archive("hang.arc", { __hang: "" });
    await writeFile(file("plain.txt"), "plain");
  });

  it("is offered the providers that match it", async () => {
    const providers = await core().request("/mounts/providers?source=/media/a.arc");
    expect(await providers.json()).toEqual({
      onEnter: [{ id: "archive.arc", label: "JSON archive" }],
      openAs: [],
    });
    await refusal(await open("plain.txt"), 501, "UNSUPPORTED");
    await refusal(await open("missing.arc"), 404, "NOT_FOUND");
  });

  it("is browsed and read like a folder, but not written", async () => {
    const root = await rootOf("a.arc");
    expect(root.label).toBe("a.arc");
    expect(root.path).toEqual({
      rootId: "media",
      mount: { source: inMedia("a.arc"), providerId: "archive.arc" },
      segments: [],
    });
    expect(await namesIn(root.path)).toEqual(["x.txt", "y.txt"]);
    const inside = formatPathText({ ...root.path, segments: ["x.txt"] });
    const content = await core().request(`/fs/content?path=${encodeURIComponent(inside)}`);
    expect([content.status, await content.text()]).toEqual([200, "inside x"]);
    const folder = await change(core(), "POST", "/plans/mkdir", { parent: root.path, name: "new" });
    expect(folder.ok).toBe(false);
  });

  it("gives its files to a copy", async () => {
    const root = await rootOf("a.arc");
    await mkdir(file("copied"));
    await copyInto(core(), { ...root.path, segments: ["x.txt"] }, "copied");
    expect(await readFile(file("copied", "x.txt"), "utf8")).toBe("inside x");
  });

  it("closes with its plugin and opens again with it", async () => {
    const root = await rootOf("a.arc");
    const client = await EventClient.welcomed(core());
    client.send({ type: "mounts.inUse", paths: [root.path] });
    expect((await change(core(), "POST", "/plugins/archive/disable")).status).toBe(200);
    // The tabs that show it leave it, and the list of plugins is another one.
    const { payload } = await client.next("mounts.closed");
    expect(payload).toEqual({ roots: [root.path], reason: "pluginUnavailable" });
    await client.next("plugins.changed");
    client.close();
    await refusal(await list(root.path), 404, "NOT_FOUND");
    expect((await change(core(), "POST", "/plugins/archive/enable")).status).toBe(200);
    expect(await namesIn(root.path)).toEqual(["x.txt", "y.txt"]);
  });

  it("closes when the file changed, and opens as it is now", async () => {
    await archive("changing.arc", { "old.txt": "old" });
    const root = await rootOf("changing.arc");
    const client = await EventClient.welcomed(core());
    // Only a client that shows the mount is told.
    client.send({ type: "mounts.inUse", paths: [root.path] });
    expect(await namesIn(root.path)).toEqual(["old.txt"]);
    await archive("changing.arc", { "new.txt": "new, and longer" });
    const { details } = await refusal(await list(root.path), 404, "NOT_FOUND");
    expect(details).toMatchObject({ reason: "sourceChanged" });
    const { payload } = await client.next("mounts.closed");
    expect(payload).toEqual({ roots: [root.path], reason: "sourceChanged" });
    client.close();
    expect(await namesIn((await rootOf("changing.arc")).path)).toEqual(["new.txt"]);
  });

  it("is unpacked and packed by operations of a plugin in jobs", async () => {
    await mkdir(file("work"));
    await writeFile(file("work", "x.txt"), "old");
    const unpack = await runCommand(core(), "plan", "archive.unpack", [inMedia("a.arc")], inMedia("work"));
    expect(unpack.plan.origin).toEqual({ kind: "plugin", pluginId: "archive" });
    expect(await readdir(file("work"))).toEqual(["x.txt"]);
    await carryOut(core(), unpack.plan.id);
    expect((await readdir(file("work"))).sort()).toEqual(["x.txt", "y.txt"]);
    expect(await readFile(file("work", "x.txt"), "utf8")).toBe("inside x");

    const both = [inMedia("work", "x.txt"), inMedia("work", "y.txt")];
    const pack = await runCommand(core(), "plan", "archive.pack", both, inMedia("work"));
    await carryOut(core(), pack.plan.id);
    const packed = JSON.parse(await readFile(file("work", "packed.arc"), "utf8")) as unknown;
    expect(packed).toEqual({ "x.txt": "inside x", "y.txt": "why" });
  });

  it("is unpacked with its folders", async () => {
    await mkdir(file("tree"));
    await archive("tree.arc", { "empty/": "", "full/": "", "full/z.txt": "deep" });
    const { plan } = await runCommand(
      core(),
      "plan",
      "archive.unpack",
      [inMedia("tree.arc")],
      inMedia("tree"),
    );
    await carryOut(core(), plan.id);
    expect((await readdir(file("tree"))).sort()).toEqual(["empty", "full"]);
    expect(await readdir(file("tree", "empty"))).toEqual([]);
    expect(await readFile(file("tree", "full", "z.txt"), "utf8")).toBe("deep");
  });

  it("ends a read of its source with the file, also inside another one", async () => {
    const inner = JSON.stringify({ __ends: "" });
    await archive("ends.arc", { __ends: "", "inner.arc": inner });
    const outer = await rootOf("ends.arc");
    const source = { ...outer.path, segments: ["inner.arc"] };
    const opened = await change(core(), "POST", "/mounts", { source });
    expect(opened.status).toBe(200);
    const { path } = RootSchema.parse(((await opened.json()) as { root: unknown }).root);
    const contentOf = async (root: VfsPathDto) => {
      const file = encodeURIComponent(formatPathText({ ...root, segments: ["ends.txt"] }));
      return (await core().request(`/fs/content?path=${file}`)).text();
    };
    const size = JSON.stringify({ __ends: "", "inner.arc": inner }).length;
    expect(await contentOf(outer.path)).toBe(`${size} 1 0 0`);
    expect(await contentOf(path)).toBe(`${inner.length} 1 0 0`);

    // An operation reads an input inside a mount, and asks for more than there is.
    await archive("holds.arc", { "small.arc": JSON.stringify({ "s.txt": "small" }) });
    const holds = await rootOf("holds.arc");
    await mkdir(file("small"));
    const input = { ...holds.path, segments: ["small.arc"] };
    const { plan } = await runCommand(core(), "plan", "archive.unpack", [input], inMedia("small"));
    await carryOut(core(), plan.id);
    expect(await readFile(file("small", "s.txt"), "utf8")).toBe("small");
  });

  it("copies and downloads no file of which its provider gives another size than it told", async () => {
    await archive("wrong.arc", {
      "less-a.txt": "content",
      "more-a.txt": "content",
      "unsized-a.txt": "content",
    });
    const root = await rootOf("wrong.arc");
    await mkdir(file("wrong"));
    const planOf = (kind: string, name: string) =>
      change(core(), "POST", "/plans/transfer", {
        kind,
        sources: [{ ...root.path, segments: [name] }],
        targetDir: inMedia("wrong"),
        conflictPolicy: "ask",
      });
    for (const name of ["less-a.txt", "more-a.txt"]) {
      const { id } = PlanSchema.parse(await (await planOf("copy", name)).json());
      const failed = await stopped(core(), (await submit(core(), id)).id);
      expect(failed.status).toBe("failed");
      expect(failed.error).toMatchObject({
        code: "PLUGIN_ERROR",
        details: { pluginId: "archive", reason: "wrongSize" },
      });
      expect(await readdir(file("wrong"))).toEqual([]);

      const inside = encodeURIComponent(formatPathText({ ...root.path, segments: [name] }));
      for (const headers of [{}, { range: "bytes=2-4" }]) {
        // Refused before the first byte, or broken off: never an answer that looks whole.
        const isWhole = async () => {
          const response = await core().request(`/fs/content?path=${inside}`, { headers });
          await response.text();
          return response.ok;
        };
        expect(await isWhole().catch(() => false)).toBe(false);
      }
    }
    // Nothing can be held against a file whose size the provider does not know.
    await copyInto(core(), { ...root.path, segments: ["unsized-a.txt"] }, "wrong");
    expect(await readFile(file("wrong", "unsized-a.txt"), "utf8")).toBe("content");
    // Nothing is moved out of an archive, so no source is removed after a copy.
    expect((await planOf("move", "less-a.txt")).ok).toBe(false);
  });

  it("knows a small file by its content, also when its provider tells no size", async () => {
    await archive("untyped.arc", { "unsized-note": "a note", note: "a note" });
    const { path } = await rootOf("untyped.arc");
    const items = ["unsized-note", "note"].map((name) => ({
      path: { ...path, segments: [name] },
      probe: true,
    }));
    const response = await change(core(), "POST", "/fs/hints", { items, edge: 100 });
    const hints = routes.fileHints.response.parse(await response.json()).items;
    expect(hints.map((hint) => hint.contentType)).toEqual(["note", "note"]);
  });

  it.each([
    ["crash", "crashed"],
    ["hang", "timeout"],
  ])("fails alone when its provider has a %s", async (failure, reason) => {
    const { details } = await refusal(await open(`${failure}.arc`), 502, "PLUGIN_ERROR");
    expect(details).toMatchObject({ reason });
    expect(await namesIn(inMedia())).toContain("a.arc");
    await mkdir(file(`after-${failure}`));
    await copyInto(core(), inMedia("plain.txt"), `after-${failure}`);
    // The plugin's process starts again, maybe after a moment, for a file it has not opened yet.
    await archive(`after-${failure}.arc`, { "z.txt": "z" });
    await expect.poll(async () => (await open(`after-${failure}.arc`)).status, { timeout: 15_000 }).toBe(200);
    expect(await namesIn((await rootOf(`after-${failure}.arc`)).path)).toEqual(["z.txt"]);
  });
});
