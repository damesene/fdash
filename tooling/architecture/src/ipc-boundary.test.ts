import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { repoPath } from "./repo-path.ts";

/**
 * Inter-process links go through the `MessageTransport` port (ADR-0014): only the transport
 * adapter may use Node's IPC channel directly, so a worker or plugin host in another language, or
 * over stdio, needs nothing but a new adapter. Tests and their fixtures are exempt (they probe the
 * channel itself).
 */

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const ALLOWED = new Set(["packages/adapters-node/src/process/parent-transport.ts"]);
const DIRECT_IPC =
  /process\.(?:send\b|connected\b|disconnect\b|on\(\s*["'](?:message|disconnect)["']|once\(\s*["'](?:message|disconnect)["'])/;

function sourceFiles(dir: string): string[] {
  const absolute = join(repo, dir);
  return readdirSync(absolute).flatMap((name) => {
    if (name === "node_modules" || name === "dist" || name === "test-fixtures") return [];
    const path = join(absolute, name);
    if (statSync(path).isDirectory()) return sourceFiles(join(dir, name));
    return /\.(ts|tsx|mjs|js)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [repoPath(repo, path)] : [];
  });
}

function directIpcUsers(dirs: readonly string[]): string[] {
  return dirs
    .flatMap(sourceFiles)
    .filter((file) => !ALLOWED.has(file) && DIRECT_IPC.test(readFileSync(join(repo, file), "utf8")));
}

describe("IPC boundary", () => {
  it("uses Node's IPC channel only in the transport adapter", () => {
    expect(directIpcUsers(["apps", "packages", "plugins"])).toEqual([]);
  });

  it("detects a violation", () => {
    expect(DIRECT_IPC.test('process.on("message", handle)')).toBe(true);
    expect(DIRECT_IPC.test("process.send?.(message)")).toBe(true);
    expect(DIRECT_IPC.test('process.once("disconnect", stop)')).toBe(true);
    expect(DIRECT_IPC.test('process.on("SIGTERM", stop)')).toBe(false);
  });
});
