import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  entryProblems,
  executableProblems,
  MAX_BYTES,
  MAX_FILES,
  shapeProblems,
  stagedShape,
} from "./staged-shape.ts";

const TMP = resolve(import.meta.dirname, "../../../.test-tmp");
let root: string;

beforeEach(async () => {
  await mkdir(TMP, { recursive: true });
  root = await mkdtemp(join(TMP, "staged-shape-"));
  await mkdir(join(root, "apps/plugin-host/dist"), { recursive: true });
  await writeFile(join(root, "apps/plugin-host/dist/main.js"), "12345");
  await writeFile(join(root, "fdash-server"), "12345");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("shape of a staged runtime", () => {
  it("passes plain files with the core and the plugin host", async () => {
    const shape = await stagedShape(root);
    expect(shape).toEqual({ files: 2, bytes: 10, links: [], modules: [] });
    expect(shapeProblems(shape)).toEqual([]);
    expect(await entryProblems(root, "linux")).toEqual([]);
  });

  it("refuses links, working ones too, without following them", async () => {
    // A cycle: following it would never end. A junction on Windows needs no privilege.
    await symlink(root, join(root, "apps", "cycle"), "junction");
    const shape = await stagedShape(root);
    expect(shape.files).toBe(2);
    expect(shapeProblems(shape)).toEqual(["apps/cycle is a link"]);
  });

  it("refuses a node_modules folder at any depth", async () => {
    await mkdir(join(root, "apps", "plugin-host", "node_modules", "zod"), { recursive: true });
    expect(shapeProblems(await stagedShape(root))).toEqual([
      "apps/plugin-host/node_modules holds packages that must be bundled",
    ]);
  });

  it("refuses too many files and too many bytes", () => {
    const shape = { files: MAX_FILES, bytes: MAX_BYTES + 100_000, links: [], modules: [] };
    expect(shapeProblems(shape)).toEqual(["500 files, the limit is 500", "62.1 MB, over 62.0 MB"]);
    expect(shapeProblems({ ...shape, files: MAX_FILES - 1, bytes: MAX_BYTES })).toEqual([]);
  });

  it("names a missing entry point", async () => {
    await rm(join(root, "apps/plugin-host/dist/main.js"));
    expect(await entryProblems(root, "win32")).toEqual([
      "fdash-server.exe is missing",
      "apps/plugin-host/dist/main.js is missing",
    ]);
  });

  it("names the server code a plugin is missing", async () => {
    for (const [id, entry] of [
      ["built", { server: "dist/server.wasm", runtime: "wasm" }],
      ["not-built", { server: "dist/server.wasm", runtime: "wasm" }],
      ["without-code", undefined],
    ] as const) {
      await mkdir(join(root, "plugins", id, "dist"), { recursive: true });
      await writeFile(join(root, "plugins", id, "manifest.json"), JSON.stringify({ id, entry }));
    }
    await writeFile(join(root, "plugins/built/dist/server.wasm"), "");
    expect(await entryProblems(root, "linux")).toEqual(["plugins/not-built/dist/server.wasm is missing"]);
  });

  it("refuses what is left of the Node core", async () => {
    await mkdir(join(root, "apps/worker/dist"), { recursive: true });
    await mkdir(join(root, "apps/server/dist"), { recursive: true });
    expect(await entryProblems(root, "linux")).toEqual([
      "apps/server belongs to the Node core",
      "apps/worker belongs to the Node core",
    ]);
  });

  it("refuses an executable of the core over its budget", async () => {
    await writeFile(join(root, "fdash-server"), "x".repeat(200_000));
    expect(await executableProblems(root, "linux")).toEqual([]);
    expect(await executableProblems(root, "linux", 100_000)).toEqual([
      "fdash-server has 0.2 MB, over 0.1 MB",
    ]);
    // Its absence is another check's problem.
    expect(await executableProblems(root, "win32", 0)).toEqual([]);
  });
});
