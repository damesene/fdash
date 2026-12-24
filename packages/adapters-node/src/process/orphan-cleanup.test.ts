import { FakeClock, InMemoryRootRegistry, InMemoryVfs, testPath as p } from "@fdash-app/application/testing";
import { type JobId, partialFileName } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { killProcessGroup, removePartialFiles } from "./orphan-cleanup.ts";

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

describe("removePartialFiles", () => {
  it("searches every page of a folder's listing", async () => {
    const partial = partialFileName("job1" as JobId, 0);
    const vfs = new InMemoryVfs({ rootId: "media" as never, clock: new FakeClock(), pageSize: 2 })
      .seedFile("/up/.a", "x")
      .seedFile("/up/.b", "x")
      .seedFile(`/up/${partial}`, "half")
      .seedFile(`/up/z/${partial}`, "half");
    const places = [{ dir: p("/media/up"), deep: true }];
    const result = await removePartialFiles(new InMemoryRootRegistry([vfs]), "job1" as JobId, places);
    expect(result).toEqual({ removed: 2, complete: true });
    expect(vfs.exists(`/up/${partial}`)).toBe(false);
  });
});
