import { join } from "node:path";
import { parseEntryName, parseRootId, unwrap, VfsPath } from "@fdash-app/domain";
import { beforeAll, describe, expect, it } from "vitest";
import { persistentEmptyFiles } from "../test-support/temp-dir.ts";
import { LocalVfsProvider } from "./local-vfs-provider.ts";

// A timing test: it runs in the serial perf run (vitest.perf.config.ts, docs/testing.md).
const rootId = unwrap(parseRootId("media"));

describe("LocalVfsProvider performance", () => {
  let provider: LocalVfsProvider;

  beforeAll(() => {
    // The root holds "big" only: the fixture folder is reused across runs, never written to.
    const big = persistentEmptyFiles("listing-10000", 10_000, (index) => `file-${index}.txt`);
    const dir = join(big, "..");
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

  it("lists 10,000 entries quickly (median of 5 runs)", async () => {
    const big = VfsPath.fromSegments(rootId, [unwrap(parseEntryName("listing-10000"))]);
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
