import { isUuidV4 } from "@fdash-app/web-core";
import { describe, expect, it, vi } from "vitest";
import { randomUuid } from "./random-uuid.ts";

const SAMPLES = 200;

function distinctV4(make: () => string): void {
  const ids = Array.from({ length: SAMPLES }, make);
  for (const id of ids) expect(isUuidV4(id), id).toBe(true);
  expect(new Set(ids).size).toBe(SAMPLES);
}

describe("randomUuid", () => {
  it("uses crypto.randomUUID where it exists (a secure context)", () => {
    const randomUUID = vi.fn(() => "0e8f1c52-3b0a-4d4e-9f6a-2c1b0d9e8f7a");
    expect(randomUuid({ randomUUID })).toBe("0e8f1c52-3b0a-4d4e-9f6a-2c1b0d9e8f7a");
    expect(randomUUID).toHaveBeenCalledOnce();
  });

  it("formats getRandomValues bytes when randomUUID is missing (plain HTTP)", () => {
    const getRandomValues = vi.fn((array: Uint8Array<ArrayBuffer>) => array.fill(0xff));
    expect(randomUuid({ getRandomValues })).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
    expect(getRandomValues).toHaveBeenCalledOnce();
  });

  it("reads the global crypto when randomUUID is missing from it and still yields distinct v4 ids", () => {
    const real = globalThis.crypto;
    vi.stubGlobal("crypto", { getRandomValues: real.getRandomValues.bind(real) });
    distinctV4(() => randomUuid());
  });

  it("falls back to Math.random without any Web Crypto and still yields distinct v4 ids", () => {
    vi.stubGlobal("crypto", undefined);
    distinctV4(() => randomUuid());
    distinctV4(() => randomUuid({}));
  });
});
