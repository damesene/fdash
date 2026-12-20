import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Turbo runs builds in strict environment mode: a variable the `build` task does not declare is
 * removed before Vite runs. A `VITE_*` variable the web bundle reads must therefore match the task's
 * `env` list, or the bundle silently falls back to its default (the build id was `dev` in every
 * image, so every client kept offering a reload).
 */

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const ENV_READ = /import\.meta\.env\.(VITE_[A-Z0-9_]+)/g;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name === "dist") return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

function viteVariablesRead(): string[] {
  const names = sourceFiles(join(repo, "apps/web/src")).flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(ENV_READ)].map((match) => match[1] ?? ""),
  );
  return [...new Set(names)].sort();
}

function passedToBuild(name: string, declared: readonly string[]): boolean {
  return declared.some((pattern) =>
    pattern.endsWith("*") ? name.startsWith(pattern.slice(0, -1)) : name === pattern,
  );
}

describe("build environment", () => {
  const turbo = JSON.parse(readFileSync(join(repo, "turbo.json"), "utf8")) as {
    tasks: { build?: { env?: string[] } };
  };
  const declared = turbo.tasks.build?.env ?? [];

  it("passes every VITE_ variable the web bundle reads through Turbo's build task", () => {
    const read = viteVariablesRead();
    expect(read).toContain("VITE_FDASH_BUILD");
    expect(read.filter((name) => !passedToBuild(name, declared))).toEqual([]);
  });

  it("detects a variable that is not declared", () => {
    expect(passedToBuild("VITE_FDASH_BUILD", [])).toBe(false);
    expect(passedToBuild("VITE_FDASH_BUILD", ["VITE_OTHER"])).toBe(false);
    expect(passedToBuild("VITE_FDASH_BUILD", ["VITE_*"])).toBe(true);
  });
});
