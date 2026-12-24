import { describe, expect, it } from "vitest";
import {
  type ListedProcess,
  linuxProcess,
  windowsProcesses,
  withDescendants,
} from "./process-descendants.ts";

const listed = (pid: number, parent: number, created?: number): ListedProcess => ({
  pid,
  parent,
  created: created === undefined ? undefined : BigInt(created),
});

describe("withDescendants", () => {
  it("finds children and their children in any order of the list, and nothing else", () => {
    const all = [listed(30, 20, 7), listed(20, 10, 6), listed(10, 1, 5), listed(1, 0, 0), listed(40, 1, 9)];
    expect(withDescendants(all, 10)).toEqual([10, 20, 30]);
    expect(withDescendants(all, 99)).toEqual([]);
  });

  it("leaves out a process whose parent has ended and whose parent's id another process has now", () => {
    // 50 and what it started ran long before the id 10 was given to the root.
    const all = [listed(10, 1, 100), listed(20, 10, 101), listed(50, 10, 3), listed(60, 50, 102)];
    expect(withDescendants(all, 10)).toEqual([10, 20]);
    // The same one level below the root.
    expect(withDescendants([...all, listed(70, 20, 4)], 10)).toEqual([10, 20]);
  });

  it("counts a child created in the same moment as its parent", () => {
    expect(withDescendants([listed(10, 1, 5), listed(20, 10, 5)], 10)).toEqual([10, 20]);
  });

  it("does not count a process without a known time", () => {
    expect(withDescendants([listed(10, 1, 5), listed(20, 10)], 10)).toEqual([10]);
    expect(withDescendants([listed(10, 1), listed(20, 10, 5)], 10)).toEqual([10]);
  });

  it("ends when ids make a circle", () => {
    const all = [listed(10, 20, 5), listed(20, 10, 5), listed(30, 30, 5)];
    expect(withDescendants(all, 10)).toEqual([10, 20]);
    expect(withDescendants(all, 30)).toEqual([30]);
  });
});

describe("the lists of the systems", () => {
  it("keeps the order of times that differ by a microsecond on Windows", () => {
    const all = windowsProcesses(
      "10 1 134110000000000010\r\n20 10 134110000000000000\r\n30 10 134110000000000020\r\n",
    );
    expect(withDescendants(all, 10)).toEqual([10, 30]);
  });

  it("never finds the idle process or System of Windows, nor what seems to be below them", () => {
    const all = windowsProcesses("0 0 \r\n4 0 5\r\n100 4 6\r\n");
    expect(all).toEqual([listed(100, 4, 6)]);
    expect([withDescendants(all, 0), withDescendants(all, 4)]).toEqual([[], []]);
  });

  it("reads a stat of Linux, whatever the name of the program is", () => {
    const rest = "10 7 7 0 -1 4194560 1 0 0 0 1 2 0 0 20 0 1 0 8812 0 0";
    expect(linuxProcess(7, `7 (a) Z 1 (b) S ${rest}`)).toEqual(listed(7, 10, 8812));
    expect(linuxProcess(7, `7 (node) Z ${rest}`)).toBeUndefined();
  });
});
