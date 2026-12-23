import { describe, expect, it } from "vitest";
import { LastLines } from "./last-lines.ts";
import { LineSplitter } from "./line-splitter.ts";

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

describe("LastLines", () => {
  it("keeps the newest lines, oldest first", () => {
    const last = new LastLines(2);
    for (const line of ["a", "b", "c"]) last.add(line);
    expect(last.list()).toEqual(["b", "c"]);
    last.clear();
    expect(last.list()).toEqual([]);
  });
});
