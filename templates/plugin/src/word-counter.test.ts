import { describe, expect, it } from "vitest";
import { WordCounter } from "./word-counter.ts";

const bytes = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));

function count(...chunks: string[]) {
  const counter = new WordCounter();
  for (const chunk of chunks) counter.add(bytes(chunk));
  return counter.counts();
}

describe("WordCounter", () => {
  it("counts lines, words and bytes", () => {
    expect(count("one two\nthree\n")).toEqual({ lines: 2, words: 3, bytes: 14 });
    expect(count("no newline at the end")).toEqual({ lines: 1, words: 5, bytes: 21 });
    expect(count("")).toEqual({ lines: 0, words: 0, bytes: 0 });
    expect(count(" \t\r\n")).toEqual({ lines: 1, words: 0, bytes: 4 });
  });

  it("counts a word split between chunks once", () => {
    expect(count("hel", "lo wor", "ld")).toEqual(count("hello world"));
  });
});
