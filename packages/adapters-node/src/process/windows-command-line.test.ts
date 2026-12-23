import { describe, expect, it } from "vitest";
import { splitWindowsCommandLine } from "./windows-command-line.ts";

describe("splitWindowsCommandLine", () => {
  it.each([
    ["node.exe  main.js\t--job=1", ["node.exe", "main.js", "--job=1"]],
    [
      String.raw`"C:\Program Files\node.exe" "D:\my app\main.js" --job=1`,
      [String.raw`C:\Program Files\node.exe`, String.raw`D:\my app\main.js`, "--job=1"],
    ],
    [String.raw`a "" b`, ["a", "", "b"]],
    [String.raw`"C:\dir\\" next`, ["C:\\dir\\", "next"]],
    [String.raw`say \"hi\" "a \"b\" c"`, ["say", '"hi"', 'a "b" c']],
    ["", []],
  ])("splits %s", (line, args) => {
    expect(splitWindowsCommandLine(line)).toEqual(args);
  });
});
