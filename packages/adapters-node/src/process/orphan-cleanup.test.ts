import { describe, expect, it } from "vitest";
import { killProcessGroup } from "./orphan-cleanup.ts";

describe("killProcessGroup", () => {
  it("signals the group on POSIX and the process on Windows, which has no groups (W2)", () => {
    const signalled: [number, string][] = [];
    const kill = (pid: number, signal: string) => {
      signalled.push([pid, signal]);
    };
    killProcessGroup(42, "linux", kill);
    killProcessGroup(42, "win32", kill);
    expect(signalled).toEqual([
      [-42, "SIGKILL"],
      [42, "SIGKILL"],
    ]);
  });

  it("treats a process that is already gone as done", () => {
    expect(() =>
      killProcessGroup(42, "linux", () => {
        throw Object.assign(new Error("gone"), { code: "ESRCH" });
      }),
    ).not.toThrow();
  });
});
