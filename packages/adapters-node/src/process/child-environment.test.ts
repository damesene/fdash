import { describe, expect, it } from "vitest";
import { childEnvironment } from "./child-environment.ts";

const PARENT = {
  SystemRoot: "C:\\Windows",
  WINDIR: "C:\\Windows",
  TEMP: "C:\\Temp",
  SECRET: "x",
  PATH: "C:\\bin",
};

describe("childEnvironment", () => {
  it("gives a POSIX child exactly the spec's variables", () => {
    expect(childEnvironment({ FDASH_PROBE: "1" }, "linux", PARENT)).toEqual({ FDASH_PROBE: "1" });
    expect(childEnvironment(undefined, "darwin", PARENT)).toEqual({});
  });

  it("adds the Windows system variables, matched case-insensitively, and nothing else", () => {
    expect(childEnvironment({ FDASH_PROBE: "1" }, "win32", PARENT)).toEqual({
      SystemRoot: "C:\\Windows",
      windir: "C:\\Windows",
      TEMP: "C:\\Temp",
      FDASH_PROBE: "1",
    });
  });

  it("lets the spec's variables win", () => {
    expect(childEnvironment({ TEMP: "D:\\t" }, "win32", PARENT).TEMP).toBe("D:\\t");
  });
});
