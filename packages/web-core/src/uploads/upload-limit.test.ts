import { describe, expect, it } from "vitest";
import { firstTooLarge, tooLargeRefusal } from "./upload-limit.ts";

describe("upload limit", () => {
  it("names the first file larger than the limit, and nothing while the limit is unknown", () => {
    expect(firstTooLarge([10, 100, 101, 500], 100)).toEqual({ index: 2, maxBytes: 100 });
    expect(firstTooLarge([10, 100], 100)).toBeUndefined();
    expect(firstTooLarge([10_000], undefined)).toBeUndefined();
  });

  it("reads the server's refusal of a file too large, and only that", () => {
    const refusal = (details: Record<string, unknown>) =>
      tooLargeRefusal({ kind: "api", code: "VALIDATION_ERROR", message: "x", details });
    expect(refusal({ reason: "tooLarge", maxBytes: 1000, index: 3 })).toEqual({ index: 3, maxBytes: 1000 });
    expect(refusal({ reason: "tooLarge", maxBytes: 1000 })).toEqual({ maxBytes: 1000 });
    expect(refusal({ reason: "sizeMismatch", expectedBytes: 3 })).toBeUndefined();
    expect(tooLargeRefusal({ kind: "api", code: "NOT_FOUND", message: "x" })).toBeUndefined();
    expect(tooLargeRefusal({ kind: "network", message: "x" })).toBeUndefined();
  });
});
