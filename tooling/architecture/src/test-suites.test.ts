import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, matchesGlob, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TEST_SUITES, type TestSuite } from "./test-suites.ts";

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
const PURE_PACKAGE = /^packages\/(domain|application|contracts|web-core|plugin-sdk)\//;
const IO_IMPORT = /from "node:(fs|fs\/promises|child_process|net|http|https|sqlite|worker_threads)"/;

function testFiles(dir: string): string[] {
  const absolute = join(repo, dir);
  return readdirSync(absolute).flatMap((name) => {
    if (name === "node_modules" || name === "dist") return [];
    const path = join(absolute, name);
    if (statSync(path).isDirectory()) return testFiles(join(dir, name));
    return TEST_FILE.test(name) && !PERF_FILE.test(name) ? [relative(repo, path)] : [];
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

const files = ["apps", "packages", "plugins", "tooling"].flatMap((dir) => {
  try {
    return testFiles(dir);
  } catch {
    return [];
  }
});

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

  it("names every test that starts a process *.process.test.ts", () => {
    const misplaced = files.filter(
      (file) =>
        file !== SELF &&
        STARTS_PROCESS.test(readFileSync(join(repo, file), "utf8")) &&
        !suitesOf(file).includes("process"),
    );
    expect(misplaced).toEqual([]);
  });

  it("keeps unit tests of the pure packages free of I/O", () => {
    const withIo = files.filter(
      (file) => PURE_PACKAGE.test(file) && IO_IMPORT.test(readFileSync(join(repo, file), "utf8")),
    );
    expect(withIo).toEqual([]);
  });

  it("detects a file outside every suite, a misplaced process test and I/O in a unit test", () => {
    expect(suitesOf("docs/stray.test.ts")).toEqual([]);
    expect(suitesOf("packages/adapters-node/src/process/x.process.test.ts")).toEqual(["process"]);
    expect(suitesOf("packages/adapters-node/src/process/x.test.ts")).toEqual(["node"]);
    expect(STARTS_PROCESS.test("const pool = new ForkWorkerPool(options);")).toBe(true);
    expect(IO_IMPORT.test('import { readFile } from "node:fs/promises";')).toBe(true);
  });
});
