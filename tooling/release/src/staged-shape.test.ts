import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MAX_BYTES,
  MAX_FILES,
  missingEntries,
  rustEntries,
  shapeProblems,
  stagedShape,
} from "./staged-shape.ts";

const TMP = resolve(import.meta.dirname, "../../../.test-tmp");
let root: string;

beforeEach(async () => {
  await mkdir(TMP, { recursive: true });
  root = await mkdtemp(join(TMP, "staged-shape-"));
  for (const app of ["worker", "plugin-host"]) {
    await mkdir(join(root, "apps", app, "dist"), { recursive: true });
    await writeFile(join(root, "apps", app, "dist", "main.js"), "12345");
  }
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("shape of a staged runtime", () => {
  it("passes plain files with the worker and plugin host entries", async () => {
    const shape = await stagedShape(root);
    expect(shape).toEqual({ files: 2, bytes: 10, links: [], modules: [] });
    expect(shapeProblems(shape)).toEqual([]);
    expect(await missingEntries(root)).toEqual([]);
  });

  it("refuses links, working ones too, without following them", async () => {
    // A cycle: following it would never end. A junction on Windows needs no privilege.
    await symlink(root, join(root, "apps", "cycle"), "junction");
    const shape = await stagedShape(root);
    expect(shape.files).toBe(2);
    expect(shapeProblems(shape)).toEqual(["apps/cycle is a link"]);
  });

  it("refuses a node_modules folder at any depth", async () => {
    await mkdir(join(root, "apps", "worker", "node_modules", "zod"), { recursive: true });
    expect(shapeProblems(await stagedShape(root))).toEqual([
      "apps/worker/node_modules holds packages that must be bundled",
    ]);
  });

  it("refuses too many files and too many bytes", () => {
    const shape = { files: MAX_FILES, bytes: MAX_BYTES + 100_000, links: [], modules: [] };
    expect(shapeProblems(shape)).toEqual(["500 files, the limit is 500", "45.1 MB, over 45.0 MB"]);
    expect(shapeProblems({ ...shape, files: MAX_FILES - 1, bytes: MAX_BYTES })).toEqual([]);
  });

  it("names a missing entry point", async () => {
    await rm(join(root, "apps/worker/dist/main.js"));
    expect(await missingEntries(root)).toEqual(["apps/worker/dist/main.js is missing"]);
  });

  it("wants the executable of the Rust core in place of the worker", async () => {
    expect(await missingEntries(root, rustEntries("linux"))).toEqual(["fdash-server is missing"]);
    await writeFile(join(root, "fdash-server.exe"), "");
    expect(await missingEntries(root, rustEntries("win32"))).toEqual([]);
  });
});
