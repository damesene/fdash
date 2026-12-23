import { describe, expect, it } from "vitest";
import { isRenditionBucket, RENDITION_BUCKETS, renditionBucketFor } from "./rendition-size-policy.ts";

describe("RenditionSizePolicy", () => {
  it("picks the smallest bucket at least as large as the shown size", () => {
    expect(renditionBucketFor(1)).toBe(128);
    expect(renditionBucketFor(128)).toBe(128);
    expect(renditionBucketFor(129)).toBe(256);
    expect(renditionBucketFor(40 * 2.625)).toBe(128);
    expect(renditionBucketFor(1920)).toBe(2048);
  });

  it("caps at the largest bucket", () => {
    expect(renditionBucketFor(8000)).toBe(2048);
  });

  it("accepts only the buckets of the table", () => {
    expect(RENDITION_BUCKETS.every(isRenditionBucket)).toBe(true);
    expect(isRenditionBucket(300)).toBe(false);
  });
});
