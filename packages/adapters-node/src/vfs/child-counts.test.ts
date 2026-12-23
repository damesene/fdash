import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Clock } from "@fdash-app/application";
import { type Entry, parseEntryName, parseRootId, unwrap, VfsPath } from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { windowsSystemTool } from "../process/windows-system-tool.ts";
import { SYMLINKS } from "../test-support/platform.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { type ChildCountLimits, countDirectChildren, DEFAULT_CHILD_COUNT_LIMITS } from "./child-counts.ts";
import { LocalVfsProvider } from "./local-vfs-provider.ts";

const root = VfsPath.root(unwrap(parseRootId("media")));
const capabilities = {
  writable: false,
  caseSensitive: true,
  supportsSymlinks: true,
  supportsPosixPermissions: true,
};
const fixedClock: Clock = { now: () => 1_000 };
/** Root ignores permission bits, so an unreadable folder cannot be simulated. */
const runsAsRoot = process.getuid?.() === 0;

/** Takes the right to list `folder` from everyone, or gives it back (Windows has no mode bits). */
function setReadable(folder: string, readable: boolean): void {
  if (process.platform !== "win32") chmodSync(folder, readable ? 0o755 : 0o000);
  // S-1-1-0 is Everyone, whose name depends on the language of Windows.
  else
    execFileSync(windowsSystemTool("icacls.exe"), [
      folder,
      ...(readable ? ["/remove:d", "*S-1-1-0"] : ["/deny", "*S-1-1-0:(RD)"]),
    ]);
}

describe("direct child counts of listed folders", () => {
  let temp: TempDir;
  let dir: string;

  beforeEach(() => {
    temp = createTempDir("child-counts");
    dir = join(temp.path, "root");
    mkdirSync(join(dir, "Nested", "Inner", "Deep"), { recursive: true });
    writeFileSync(join(dir, "Nested", "a.txt"), "a");
    writeFileSync(join(dir, "Nested", ".hidden"), "");
    mkdirSync(join(dir, "Empty"));
    writeFileSync(join(dir, "file.txt"), "file");
  });

  afterEach(() => temp.remove());

  function provider(limits: ChildCountLimits = DEFAULT_CHILD_COUNT_LIMITS): LocalVfsProvider {
    return new LocalVfsProvider({
      root,
      osPath: dir,
      capabilities,
      platform: "linux",
      clock: fixedClock,
      childCounts: limits,
    });
  }

  async function listed(limits?: ChildCountLimits): Promise<Map<string, Entry>> {
    const listing = unwrap(await provider(limits).list(root));
    return new Map(listing.entries.map((entry) => [entry.name as string, entry]));
  }

  it("counts direct children of folders, hidden ones included, and leaves files without a count", async () => {
    const entries = await listed();
    expect(entries.get("Nested")?.childCount).toBe(3);
    expect(entries.get("Empty")?.childCount).toBe(0);
    expect(entries.get("file.txt")).toBeDefined();
    expect(entries.get("file.txt")?.childCount).toBeUndefined();
    const nested = unwrap(await provider().list(root.child(unwrap(parseEntryName("Nested")))));
    expect(nested.entries.find((entry) => entry.name === "Inner")?.childCount).toBe(1);
  });

  it.runIf(SYMLINKS)("never follows a symlink to a folder for counting", async () => {
    symlinkSync(join(dir, "Nested"), join(dir, "link"));
    const entries = await listed();
    expect(entries.get("link")?.kind).toBe("symlink");
    expect(entries.get("link")?.childCount).toBeUndefined();
  });

  it.skipIf(runsAsRoot)("leaves the count out for a folder it cannot read, and still lists", async () => {
    mkdirSync(join(dir, "Locked"));
    writeFileSync(join(dir, "Locked", "x"), "");
    setReadable(join(dir, "Locked"), false);
    try {
      const entries = await listed();
      expect(entries.get("Locked")?.kind).toBe("directory");
      expect(entries.get("Locked")?.childCount).toBeUndefined();
      expect(entries.get("Nested")?.childCount).toBe(3);
    } finally {
      setReadable(join(dir, "Locked"), true);
    }
  });

  it("counts nothing when the listing has more folders than the threshold", async () => {
    const entries = await listed({ ...DEFAULT_CHILD_COUNT_LIMITS, maxDirectories: 1 });
    expect(entries.get("Nested")?.childCount).toBeUndefined();
    expect(entries.get("Empty")?.childCount).toBeUndefined();
    expect(entries.size).toBe(3);
  });

  it("starts no counts once the time budget is spent", async () => {
    const entries = await listed({ ...DEFAULT_CHILD_COUNT_LIMITS, budgetMs: 0 });
    expect(entries.get("Nested")?.childCount).toBeUndefined();
    expect(entries.get("Empty")?.childCount).toBeUndefined();
  });

  it("keeps the counts finished in time and drops the rest", async () => {
    let now = 0;
    const ticking: Clock = { now: () => (now += 10) };
    const counts = await countDirectChildren(
      [join(dir, "Nested"), join(dir, "Empty"), join(dir, "Nested", "Inner")].map((p) => Buffer.from(p)),
      { clock: ticking, limits: { concurrency: 1, budgetMs: 25, maxDirectories: 10 } },
    );
    // Deadline 35: the first check (20) and the second (30) are in time, the third (40) is not.
    expect(counts).toEqual([3, 0, undefined]);
  });

  it("gives no count for a path that vanished or is not a folder", async () => {
    const counts = await countDirectChildren(
      [join(dir, "missing"), join(dir, "file.txt")].map((p) => Buffer.from(p)),
      { clock: fixedClock, limits: DEFAULT_CHILD_COUNT_LIMITS },
    );
    expect(counts).toEqual([undefined, undefined]);
  });
});
