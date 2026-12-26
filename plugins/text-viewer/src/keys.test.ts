import { expect, it } from "vitest";
import { isLetter, type KeyPress } from "./keys.ts";

const press = (key: string, more: Partial<KeyPress> = {}): KeyPress => ({
  key,
  code: "KeyZ",
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...more,
});

it("goes by the letter, and by the place of the key when Alt types something else", () => {
  expect(isLetter(press("z", { altKey: true }), "z", "Alt")).toBe(true);
  expect(isLetter(press("Ω", { altKey: true }), "z", "Alt")).toBe(true);
  // On a Czech or German keyboard this key is Y.
  expect(isLetter(press("y", { altKey: true }), "z", "Alt")).toBe(false);
  expect(isLetter(press("F", { code: "KeyF", ctrlKey: true }), "f", "Ctrl")).toBe(true);
  expect(isLetter(press("f", { code: "KeyF", metaKey: true }), "f", "Ctrl")).toBe(true);
});

it("wants exactly its modifier", () => {
  expect(isLetter(press("z"), "z", "Alt")).toBe(false);
  expect(isLetter(press("z", { altKey: true, ctrlKey: true }), "z", "Alt")).toBe(false);
  expect(isLetter(press("z", { altKey: true, shiftKey: true }), "z", "Alt")).toBe(false);
});
