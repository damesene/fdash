import { readdirSync, statSync } from "node:fs";
import { join, matchesGlob } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readSources } from "./read-sources.ts";
import { repoPath } from "./repo-path.ts";
import { PERF_INCLUDE, TEST_SUITES, type TestSuite } from "./test-suites.ts";

/**
 * Guards the split into test suites (docs/testing.md "Test suites"): every test file runs in
 * exactly one suite, tests that start processes are in the process suite, and unit tests of the
 * pure packages touch no I/O. Without this a new file outside every glob would silently never run.
 */

const repo = fileURLToPath(new URL("../../../", import.meta.url));
/** This file names the patterns it looks for. */
const SELF = "tooling/architecture/src/test-suites.test.ts";
const TEST_FILE = /\.test\.tsx?$/;
const PERF_FILE = /\.perf\.test\.tsx?$/;
/** Starting a child process that lives longer than one call (a worker, a plugin host). */
const STARTS_PROCESS = /ForkProcessLauncher|ForkWorkerPool|ForkPluginHost|\bfork\(|\bspawn\(/;
/** Running a short command that ends within the call: allowed in the node and process suites. */
const RUNS_COMMAND = /\b(execFile|execFileSync|execSync|spawnSync)\(/;
const PURE_PACKAGE = /^packages\/(domain|application|contracts|web-core|plugin-sdk)\//;
const IO_IMPORT = /from "node:(fs|fs\/promises|child_process|net|http|https|sqlite|worker_threads)"/;

/** Every `*.test.ts(x)` file under `dir`, perf files included. */
function allTestFiles(dir: string): string[] {
  const absolute = join(repo, dir);
  return readdirSync(absolute).flatMap((name) => {
    if (name === "node_modules" || name === "dist") return [];
    const path = join(absolute, name);
    if (statSync(path).isDirectory()) return allTestFiles(join(dir, name));
    return TEST_FILE.test(name) ? [repoPath(repo, path)] : [];
  });
}

function inSuite(file: string, suite: TestSuite): boolean {
  return (
    suite.include.some((glob) => matchesGlob(file, glob)) &&
    !suite.exclude.some((glob) => matchesGlob(file, glob))
  );
}

function suitesOf(file: string): string[] {
  return TEST_SUITES.filter((suite) => inSuite(file, suite)).map((suite) => suite.name);
}

/** Everywhere code lives, the plugin template included (its tests must run too). */
const everything = ["apps", "packages", "plugins", "templates", "tooling"].flatMap((dir) => {
  try {
    return allTestFiles(dir);
  } catch {
    return [];
  }
});
const files = everything.filter((file) => !PERF_FILE.test(file));
const perfFiles = everything.filter((file) => PERF_FILE.test(file));

function inPerfRun(file: string): boolean {
  return PERF_INCLUDE.some((glob) => matchesGlob(file, glob));
}

describe("test suites", () => {
  it("finds the test files", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it("puts every test file in exactly one suite", () => {
    const wrong = files
      .map((file) => ({ file, suites: suitesOf(file) }))
      .filter(({ suites }) => suites.length !== 1);
    expect(wrong).toEqual([]);
  });

  it("names every test that starts a process *.process.test.ts", async () => {
    const misplaced = (await readSources(files)).filter(
      ({ file, source }) =>
        file !== SELF && STARTS_PROCESS.test(source) && !suitesOf(file).includes("process"),
    );
    expect(misplaced.map(({ file }) => file)).toEqual([]);
  });

  it("runs every perf file in the perf run", () => {
    expect(perfFiles.length).toBeGreaterThan(0);
    expect(perfFiles.filter((file) => !inPerfRun(file))).toEqual([]);
  });

  it("runs short commands only in the node and process suites", async () => {
    const misplaced = (await readSources(files)).filter(
      ({ file, source }) =>
        file !== SELF &&
        RUNS_COMMAND.test(source) &&
        !suitesOf(file).some((suite) => suite === "node" || suite === "process"),
    );
    expect(misplaced.map(({ file }) => file)).toEqual([]);
  });

  it("keeps unit tests of the pure packages free of I/O", async () => {
    const withIo = (await readSources(files.filter((file) => PURE_PACKAGE.test(file)))).filter(({ source }) =>
      IO_IMPORT.test(source),
    );
    expect(withIo.map(({ file }) => file)).toEqual([]);
  });

  it("detects a file outside every suite, a misplaced process test and I/O in a unit test", () => {
    expect(suitesOf("docs/stray.test.ts")).toEqual([]);
    expect(suitesOf("packages/adapters-node/src/process/x.process.test.ts")).toEqual(["process"]);
    expect(suitesOf("packages/adapters-node/src/process/x.test.ts")).toEqual(["node"]);
    expect(STARTS_PROCESS.test("const pool = new ForkWorkerPool(options);")).toBe(true);
    expect(RUNS_COMMAND.test('execFileSync("mkfifo", [path]);')).toBe(true);
    expect(RUNS_COMMAND.test("spawnSync(command);")).toBe(true);
    expect(suitesOf("templates/other/src/x.test.ts")).toEqual([]);
    expect(suitesOf("templates/plugin/src/x.test.ts")).toEqual(["node"]);
    expect(inPerfRun("packages/adapters-node/src/vfs/x.perf.test.ts")).toBe(true);
    expect(inPerfRun("docs/x.perf.test.ts")).toBe(false);
    expect(IO_IMPORT.test('import { readFile } from "node:fs/promises";')).toBe(true);
  });
});
