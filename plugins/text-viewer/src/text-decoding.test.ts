import { describe, expect, it } from "vitest";
import { looksBinary, showControls, TextDecoding, totalOf } from "./text-decoding.ts";

const bytes = (...values: number[]) => new Uint8Array(values);
const utf8 = (text: string) => new TextEncoder().encode(text);

describe("TextDecoding", () => {
  it("decodes UTF-8 across parts, also a character split between them", () => {
    const decoding = new TextDecoding();
    const all = utf8("Příliš žluťoučký kůň");
    const first = decoding.push(all.subarray(0, 2), false);
    const second = decoding.push(all.subarray(2), true);
    expect(first.text + second.text).toBe("Příliš žluťoučký kůň");
    expect(second).toMatchObject({ reset: false, encoding: "utf-8", binary: false });
  });

  it("falls back to Windows-1252 for the whole file when a later part is not UTF-8", () => {
    const decoding = new TextDecoding();
    expect(decoding.push(utf8("caf"), false).encoding).toBe("utf-8");
    const fallback = decoding.push(bytes(0xe9, 0x20, 0x80), true);
    expect(fallback).toEqual({ text: "café €", reset: true, encoding: "windows-1252", binary: false });
    expect(decoding.encoding).toBe("windows-1252");
  });

  it("shows a binary file as text with its control characters as pictures, never failing", () => {
    const decoding = new TextDecoding();
    const decoded = decoding.push(bytes(0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01, 0xff, 0x0a), true);
    expect(decoded).toEqual({ text: "␡ELF␀␁ÿ\n", reset: true, encoding: "windows-1252", binary: true });
  });
});

describe("helpers", () => {
  it("keep tabs and line breaks, show other controls", () => {
    expect(showControls("a\tb\r\nc\u0007")).toBe("a\tb\r\nc␇");
  });

  it("tell binary starts from text", () => {
    expect(looksBinary(utf8("plain text\n"))).toBe(false);
    expect(looksBinary(bytes(0x41, 0x00))).toBe(true);
    expect(looksBinary(new Uint8Array())).toBe(false);
  });

  it("read the total size from Content-Range", () => {
    expect(totalOf("bytes 0-9/1234")).toBe(1234);
    expect(totalOf("bytes */1234")).toBe(1234);
    expect(totalOf("bytes 0-9/*")).toBeUndefined();
    expect(totalOf(null)).toBeUndefined();
  });
});
