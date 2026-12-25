import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stageBuiltinPlugins } from "../../docker/stage-plugins.mjs";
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

  const RUST = { server: "dist/server.wasm", runtime: "wasm" };
  const plugin = async (id: string, entry: object | undefined, ...files: string[]) => {
    await mkdir(join(root, "plugins", id, "dist/licenses"), { recursive: true });
    await writeFile(join(root, "plugins", id, "manifest.json"), JSON.stringify({ id, entry }));
    for (const file of files) await writeFile(join(root, "plugins", id, "dist", file), "");
  };

  it("names the server code and the licence texts a plugin is missing", async () => {
    await plugin("built", RUST, "server.wasm", "licenses/rust-crates.md");
    await plugin("no-code", RUST, "licenses/rust-crates.md");
    await plugin("no-texts", RUST, "server.wasm");
    await plugin("javascript", { server: "dist/server.js" }, "server.js");
    await plugin("pages-only", undefined);
    expect(await entryProblems(root, "linux")).toEqual([
      "plugins/no-code/dist/server.wasm is missing",
      "plugins/no-texts/dist/licenses/rust-crates.md is missing",
    ]);
  });

  it("refuses server code that no manifest names", async () => {
    await plugin("javascript", { server: "dist/server.js" }, "server.js", "server.wasm");
    await plugin("rust", RUST, "server.js", "server.wasm", "licenses/rust-crates.md");
    expect(await entryProblems(root, "linux")).toEqual([
      "plugins/javascript/dist/server.wasm is not the server code its manifest names",
      "plugins/rust/dist/server.js is not the server code its manifest names",
    ]);
  });

  it("gets only the server code the manifest names from a plugin built in both forms", async () => {
    await plugin("javascript", { server: "dist/server.js" }, "server.js", "chunk.js", "server.wasm");
    await plugin("rust", RUST, "server.js", "server.wasm", "licenses/rust-crates.md");
    const target = join(root, "staged");
    stageBuiltinPlugins(root, target);
    const files = await readdir(join(target, "plugins"), { recursive: true, withFileTypes: true });
    const named = files.filter((file) => file.isFile()).map(({ parentPath, name }) => join(parentPath, name));
    expect(named.map((path) => relative(target, path).replaceAll("\\", "/")).sort()).toEqual([
      "plugins/javascript/dist/chunk.js",
      "plugins/javascript/dist/server.js",
      "plugins/javascript/manifest.json",
      "plugins/rust/dist/licenses/rust-crates.md",
      "plugins/rust/dist/server.wasm",
      "plugins/rust/manifest.json",
    ]);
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
