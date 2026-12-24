import { describe, expect, it } from "vitest";
import { LastLines } from "./last-lines.ts";
import { LineSplitter, MAX_LINE_CHARACTERS } from "./line-splitter.ts";

describe("LineSplitter", () => {
  it("joins lines split across chunks and accepts Windows line ends", () => {
    const lines: string[] = [];
    const splitter = new LineSplitter((line) => lines.push(line));
    splitter.push("first\r\nsec");
    splitter.push("ond\n\nthi");
    expect(lines).toEqual(["first", "second"]);
    splitter.push("rd\r");
    splitter.end();
    expect(lines).toEqual(["first", "second", "third"]);
  });

  it("skips blank lines", () => {
    const lines: string[] = [];
    const splitter = new LineSplitter((line) => lines.push(line));
    splitter.push("  \n\r\n");
    splitter.end();
    expect(lines).toEqual([]);
  });
});

describe("LineSplitter with a line that does not end", () => {
  it("hands on its beginning at once and drops the rest of it", () => {
    const lines: string[] = [];
    const splitter = new LineSplitter((line) => lines.push(line));
    const chunk = "x".repeat(MAX_LINE_CHARACTERS / 4);
    for (let time = 0; time < 3; time += 1) splitter.push(chunk);
    expect(lines).toEqual([]);
    for (let time = 0; time < 100; time += 1) splitter.push(chunk);
    expect(lines).toEqual(["x".repeat(MAX_LINE_CHARACTERS)]);
    splitter.push("end\nnext\n");
    expect(lines.slice(1)).toEqual(["next"]);
    splitter.push(`${"y".repeat(2 * MAX_LINE_CHARACTERS)}\nlast`);
    splitter.end();
    expect(lines.slice(2)).toEqual(["y".repeat(MAX_LINE_CHARACTERS), "last"]);
  });
});

describe("LastLines", () => {
  it("keeps the newest lines, oldest first", () => {
    const last = new LastLines(2);
    for (const line of ["a", "b", "c"]) last.add(line);
    expect(last.list()).toEqual(["b", "c"]);
    last.clear();
    expect(last.list()).toEqual([]);
  });
});
