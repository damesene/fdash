import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readSources } from "./read-sources.ts";
import { repoPath } from "./repo-path.ts";

/**
 * Inter-process links go through the `MessageTransport` port (ADR-0014): only the transport
 * adapter may use Node's IPC channel directly, so a worker or plugin host in another language, or
 * over stdio, needs nothing but a new adapter. The desktop app's links (C-135) use Electron's IPC
 * (`ipcMain`, `ipcRenderer`, `parentPort`, `utilityProcess`, `MessageChannelMain`) only in the
 * files that set up its channels and hand them to `ChannelPort`. Tests and their fixtures are
 * exempt (they probe the channel itself).
 */

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const ALLOWED = new Set(["packages/adapters-node/src/process/fork-parent-transport.ts"]);
const DIRECT_IPC =
  /process\.(?:send\b|connected\b|disconnect\b|on\(\s*["'](?:message|disconnect)["']|once\(\s*["'](?:message|disconnect)["'])/;
/** The desktop app's files that open its process links, each with what it does. */
const ELECTRON_ALLOWED = new Set([
  // The main process: starts the core utility process and passes it the windows' ports.
  "apps/desktop/src/main/core/utility-core.ts",
  // The main process: a window asks for its channel and gets it; the window buttons' colours.
  "apps/desktop/src/main/main.ts",
  // The preload: the page's end of its channel and the four calls of the bridge.
  "apps/desktop/src/preload/preload.cts",
  // The core utility process: its end of the main process link.
  "apps/desktop/src/core/host-link.ts",
]);
const ELECTRON_IPC = /\b(?:ipcMain|ipcRenderer|parentPort|utilityProcess|MessageChannelMain)\b/;

function sourceFiles(dir: string): string[] {
  const absolute = join(repo, dir);
  return readdirSync(absolute).flatMap((name) => {
    if (name === "node_modules" || name === "dist" || name === "test-fixtures") return [];
    const path = join(absolute, name);
    if (statSync(path).isDirectory()) return sourceFiles(join(dir, name));
    return /\.(ts|tsx|cts|mjs|js)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [repoPath(repo, path)] : [];
  });
}

async function directIpcUsers(
  dirs: readonly string[],
  pattern = DIRECT_IPC,
  allowed = ALLOWED,
): Promise<string[]> {
  const files = dirs.flatMap(sourceFiles).filter((file) => !allowed.has(file));
  return (await readSources(files)).filter(({ source }) => pattern.test(source)).map(({ file }) => file);
}

describe("IPC boundary", () => {
  it("uses Node's IPC channel only in the transport adapter", async () => {
    expect(await directIpcUsers(["apps", "packages", "plugins"])).toEqual([]);
  });

  it("uses Electron's IPC only where the desktop app opens its channels", async () => {
    expect(await directIpcUsers(["apps", "packages", "plugins"], ELECTRON_IPC, ELECTRON_ALLOWED)).toEqual([]);
  });

  it("detects an Electron IPC violation", () => {
    expect(ELECTRON_IPC.test('ipcMain.on("x", handle)')).toBe(true);
    expect(ELECTRON_IPC.test("process.parentPort.on('message', handle)")).toBe(true);
    expect(ELECTRON_IPC.test("const core = utilityProcess")).toBe(true);
    expect(ELECTRON_IPC.test("window.postMessage(message, origin)")).toBe(false);
  });

  it("detects a violation", () => {
    expect(DIRECT_IPC.test('process.on("message", handle)')).toBe(true);
    expect(DIRECT_IPC.test("process.send?.(message)")).toBe(true);
    expect(DIRECT_IPC.test('process.once("disconnect", stop)')).toBe(true);
    expect(DIRECT_IPC.test('process.on("SIGTERM", stop)')).toBe(false);
  });
});
