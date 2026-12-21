import { describe, expect, it } from "vitest";
import { Sha256 } from "./sha256.ts";

const ascii = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));

describe("Sha256", () => {
  it("matches the FIPS 180-4 test vectors", () => {
    expect(new Sha256().hex()).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(new Sha256().update(ascii("abc")).hex()).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(new Sha256().update(ascii("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).hex()).toBe(
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    );
    expect(new Sha256().update(new Uint8Array(1_000_000).fill(0x61)).hex()).toBe(
      "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0",
    );
  });

  it("gives the same digest however the bytes are split into chunks", () => {
    const data = Uint8Array.from({ length: 1_000 }, (_, index) => (index * 31) % 256);
    const whole = new Sha256().update(data).hex();
    for (const size of [1, 55, 56, 63, 64, 65, 333]) {
      const hash = new Sha256();
      for (let offset = 0; offset < data.length; offset += size)
        hash.update(data.subarray(offset, offset + size));
      expect(hash.hex()).toBe(whole);
    }
  });

  it("refuses more data after the digest", () => {
    const hash = new Sha256();
    hash.hex();
    expect(() => hash.update(ascii("x"))).toThrow(/already/);
  });
});
