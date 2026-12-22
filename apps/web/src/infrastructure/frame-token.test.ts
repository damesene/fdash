import { FrameTokenSchema } from "@fdash-app/contracts";
import { describe, expect, it, vi } from "vitest";
import { frameToken } from "./frame-token.ts";

describe("frameToken", () => {
  it("is 128 random bits as hex, valid for the frame protocol and different every time", () => {
    const tokens = Array.from({ length: 100 }, () => frameToken());
    for (const token of tokens) {
      expect(token).toMatch(/^[0-9a-f]{32}$/);
      expect(FrameTokenSchema.safeParse(token).success).toBe(true);
    }
    expect(new Set(tokens).size).toBe(100);
  });

  it("uses getRandomValues and has no non-cryptographic fallback", () => {
    const getRandomValues = vi.fn((array: Uint8Array<ArrayBuffer>) => array.fill(0xab));
    expect(frameToken({ getRandomValues })).toBe("ab".repeat(16));
    expect(() => frameToken({})).toThrow(/Web Crypto/);
  });
});
