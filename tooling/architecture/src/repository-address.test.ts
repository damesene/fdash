import { readdirSync } from "node:fs";
import { join, matchesGlob } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readSources } from "./read-sources.ts";

/**
 * The repository and its GHCR image are `fdash-app/fdash` since the transfer of 2026-12-24
 * (decisions-log). GitHub redirects the old address, so a leftover would go unnoticed; this test
 * finds it. The maintainer's account name alone (CLA.md) is not an address.
 */
const repo = fileURLToPath(new URL("../../../", import.meta.url));
/** Written in two parts so that this file does not match itself. */
const OLD_ADDRESS = ["damesene", "fdash"].join("/");

/** Files that may name the old address, each with its reason. */
const EXCEPTIONS: Readonly<Record<string, string>> = {
  "docs/decisions-log.md": "history: entries are not rewritten",
  "docs/progress/m*-*.md": "history: milestone plans and reviews",
};

const TEXT_FILE = /(\.(ts|tsx|cts|mts|js|mjs|cjs|json|md|ya?ml|sh|html|css|toml|rs|wit)|\/Dockerfile)$/;
/** Dependencies, build output and scratch folders. */
const SKIPPED = new Set(["node_modules", "dist", "build", "target", "coverage", "stage", "release"]);

function textFiles(dir: string): string[] {
  return readdirSync(join(repo, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isFile()) return TEXT_FILE.test(path) ? [path.slice(2)] : [];
    const hidden = entry.name.startsWith(".") && entry.name !== ".github";
    // `release` is the desktop app's output, but also the source folder `tooling/release`.
    const skipped = SKIPPED.has(entry.name) && path !== "./tooling/release";
    return entry.isDirectory() && !hidden && !skipped ? textFiles(path) : [];
  });
}

const files = textFiles(".");

// It reads every file of the repository: over 5 s on a busy machine.
describe("the repository address", { timeout: 60_000 }, () => {
  it("reads the files that carry it", () => {
    expect(files).toEqual(
      expect.arrayContaining([
        "README.md",
        ".github/workflows/release.yml",
        "apps/web/src/features/about/use-about.ts",
        "packages/plugin-sdk/package.json",
        "tooling/release/src/release-notes.test.ts",
      ]),
    );
  });

  it("is nowhere the one from before the transfer", async () => {
    const checked = files.filter((file) => !Object.keys(EXCEPTIONS).some((glob) => matchesGlob(file, glob)));
    const leftovers = (await readSources(checked)).filter(({ source }) =>
      source.toLowerCase().includes(OLD_ADDRESS),
    );
    expect(leftovers.map(({ file }) => file)).toEqual([]);
  });
});
