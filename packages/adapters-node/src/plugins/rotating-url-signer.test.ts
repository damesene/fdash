import { describe, expect, it } from "vitest";
import { RotatingUrlSigner, URL_KEY_ROTATION_MS } from "./rotating-url-signer.ts";

const DAY = URL_KEY_ROTATION_MS;

function setup() {
  let now = 10 * DAY;
  const signer = new RotatingUrlSigner({ clock: { now: () => now } });
  return { signer, at: (ms: number) => (now = ms) };
}

describe("RotatingUrlSigner", () => {
  it("rotates its key daily and keeps the previous day's key, so a token lives across the rotation", () => {
    const { signer, at } = setup();
    at(11 * DAY - 1);
    const lateToken = signer.sign("late");
    at(11 * DAY + 5);
    expect(signer.verify(lateToken)).toBe("late");
    // Made with the new key: a new day signs differently.
    expect(signer.sign("late")).not.toBe(lateToken);
    at(12 * DAY - 1);
    expect(signer.verify(lateToken)).toBe("late");
  });

  it("forgets a key two rotations old, and every token it signed", () => {
    const { signer, at } = setup();
    const token = signer.sign("old");
    at(12 * DAY);
    expect(signer.verify(token)).toBeUndefined();
    at(10 * DAY);
    // Going back in time does not bring a forgotten key back.
    expect(signer.verify(token)).toBeUndefined();
  });

  it("refuses tokens of another signer and tampered ones", () => {
    const { signer } = setup();
    const other = new RotatingUrlSigner({ clock: { now: () => 10 * DAY } });
    const token = signer.sign("payload");
    expect(other.verify(token)).toBeUndefined();
    expect(signer.verify(`${token}x`)).toBeUndefined();
    expect(signer.verify("nonsense")).toBeUndefined();
  });
});
