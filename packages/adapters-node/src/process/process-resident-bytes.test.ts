import { describe, expect, it } from "vitest";
import { processResidentBytes } from "./process-resident-bytes.ts";

describe("processResidentBytes", () => {
  it.runIf(process.platform !== "win32")("reads this process's resident set", async () => {
    const bytes = await processResidentBytes(process.pid);
    expect(bytes).toBeDefined();
    // A Node process with Vitest loaded holds tens of MiB at least, near what it reads itself.
    expect(bytes ?? 0).toBeGreaterThan(10 * 2 ** 20);
    expect(Math.abs((bytes ?? 0) - process.memoryUsage.rss())).toBeLessThan(256 * 2 ** 20);
  });

  it("has no reading for a process that does not exist, an invalid pid or Windows", async () => {
    expect(await processResidentBytes(2 ** 22 + 12_345)).toBeUndefined();
    expect(await processResidentBytes(0)).toBeUndefined();
    expect(await processResidentBytes(-1)).toBeUndefined();
    expect(await processResidentBytes(process.pid, "win32")).toBeUndefined();
  });
});
