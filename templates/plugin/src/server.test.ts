import { createPluginHarness } from "@fdash-app/plugin-sdk/testing";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json" with { type: "json" };
import { pathJson } from "./paths.ts";
import plugin from "./server.ts";

/**
 * The plugin's contract test: its server module in the SDK's harness, which plays fdash in memory
 * (fake files, streams, key-value store) and validates the manifest as fdash does.
 */
const files = { "notes/a.txt": "one two\nthree\n", "notes/b.md": "# Title", "notes/sub/": "" };
const harness = () => createPluginHarness(plugin, { manifest, files, chunkSize: 4 });

describe("word-count plugin", () => {
  it("answers the handshake with the capabilities of its manifest", async () => {
    for (const context of ["host", "task"] as const) {
      expect(await harness().hello(context)).toMatchObject({
        requires: manifest.capabilities.requires,
        uses: manifest.capabilities.uses,
      });
    }
  });

  it("starts the count task for the selection", async () => {
    const h = harness();
    const selection = [h.path("notes/a.txt"), h.path("notes/b.md")];
    expect(await h.command("word-count.count", { selection })).toEqual({
      tag: "startTask",
      val: { taskId: "count", input: { paths: selection.map(pathJson) }, label: "Count words in 2 files" },
    });
    expect(await h.command("word-count.count")).toMatchObject({ tag: "showMessage" });
  });

  it("counts the files as they stream and reports progress", async () => {
    const h = harness();
    const paths = ["notes/a.txt", "notes/b.md", "notes/sub"].map((path) => pathJson(h.path(path)));
    const result = await h.task("count", { paths });
    expect(result.report?.rows).toEqual([
      { name: "a.txt", lines: 2, words: 3, bytes: 14 },
      { name: "b.md", lines: 1, words: 2, bytes: 7 },
      { name: "sub", lines: null, words: null, bytes: null },
    ]);
    expect(h.progress.at(-1)).toEqual({ phase: "working", itemsDone: 3, itemsTotal: 3 });
    // It only reads: no HTTP, no key-value data, no outputs.
    const used = new Set(
      h.messages.filter((message) => message.to === "host").map((message) => message.method),
    );
    expect([...used].sort()).toEqual(["files.read", "files.stat", "job.progress"]);
  });

  it("refuses a task without files", async () => {
    await expect(harness().task("count", {})).rejects.toMatchObject({ code: "invalidInput" });
  });
});
