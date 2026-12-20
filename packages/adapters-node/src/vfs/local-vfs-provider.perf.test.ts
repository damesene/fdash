import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEntryName, parseRootId, unwrap, VfsPath } from "@fdash/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { LocalVfsProvider } from "./local-vfs-provider.ts";

// A timing test: it runs in the serial perf run (vitest.perf.config.ts, docs/testing.md).
const rootId = unwrap(parseRootId("media"));

describe("LocalVfsProvider performance", () => {
  let temp: TempDir;
  let provider: LocalVfsProvider;

  beforeAll(() => {
    temp = createTempDir("local-vfs-perf");
    const dir = join(temp.path, "root");
    mkdirSync(join(dir, "big"), { recursive: true });
    for (let index = 0; index < 10_000; index += 1) writeFileSync(join(dir, "big", `file-${index}.txt`), "");
    provider = new LocalVfsProvider({
      root: VfsPath.root(rootId),
      osPath: dir,
      capabilities: {
        writable: false,
        caseSensitive: true,
        supportsSymlinks: true,
        supportsPosixPermissions: true,
      },
      platform: "linux",
    });
  });

  afterAll(() => temp.remove());

  it("lists 10,000 entries quickly (median of 5 runs)", async () => {
    const big = VfsPath.fromSegments(rootId, [unwrap(parseEntryName("big"))]);
    const timings: number[] = [];
    for (let run = 0; run < 5; run += 1) {
      const started = performance.now();
      const listing = unwrap(await provider.list(big));
      timings.push(performance.now() - started);
      expect(listing.entries).toHaveLength(10_000);
    }
    expect([...timings].sort((a, b) => a - b)[2]).toBeLessThan(500);
  });
});
