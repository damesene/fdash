import type { JobDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { TabJobs } from "./tab-jobs.ts";

describe("the jobs of tabs", () => {
  it("are the tasks a page started and the jobs of their plans", () => {
    const jobs = new TabJobs();
    jobs.taskStarted("t1", "task");
    jobs.taskStarted("t2", "other");
    expect(jobs.awaited.get("task")).toBe("t1");
    jobs.settled(["task"]);
    jobs.jobStarted("plan", "task");
    // Of a command in a menu.
    jobs.jobStarted("copy", undefined);
    expect(jobs.ofTab("t1")).toEqual([
      { id: "task", isAwaited: false },
      { id: "plan", isAwaited: false },
    ]);
    expect([...jobs.awaited.keys()]).toEqual(["other"]);
  });

  it("go with their tab, and what is awaited still is", () => {
    const [from, to] = [new TabJobs(), new TabJobs("w")];
    from.taskStarted("t1", "task");
    to.receive("w", from.ofTab("t1"));
    from.release("t1");
    expect(from.all().size).toBe(0);
    expect([...to.awaited]).toEqual([["task", "w"]]);
  });

  it("stay its jobs when they are run again", () => {
    const jobs = new TabJobs();
    jobs.taskStarted("t1", "task");
    const list = [{ id: "task", retriedAs: "again" }, { id: "copy", retriedAs: "copy 2" }, { id: "again" }];
    jobs.follow(list as unknown as JobDto[]);
    const all = jobs.all();
    expect(jobs.ofTab("t1").map(({ id }) => id)).toEqual(["task", "again"]);
    // The next list says nothing new.
    jobs.follow(list as unknown as JobDto[]);
    expect(jobs.all()).toBe(all);
  });

  it("are all jobs in a window with one tab", () => {
    const jobs = new TabJobs("w");
    let heard = 0;
    jobs.subscribe(() => {
      heard += 1;
    });
    jobs.jobStarted("command", undefined);
    expect([jobs.ofTab("w"), heard]).toEqual([[{ id: "command", isAwaited: false }], 1]);
  });

  it("belong to nobody once their tab is closed or the core does not list them any more", () => {
    const jobs = new TabJobs();
    const list = (...ids: string[]) => jobs.follow(ids.map((id) => ({ id })) as unknown as JobDto[]);
    for (const id of ["gone", "stays"]) jobs.taskStarted("t1", id);
    jobs.taskStarted("t2", "closed");
    list("gone", "stays", "closed");
    jobs.taskStarted("t1", "new");
    list("stays", "closed");
    // The core has not told of the new one yet.
    expect([...jobs.all().keys()]).toEqual(["stays", "closed", "new"]);
    jobs.keep(["t1"]);
    expect([...jobs.all().keys()]).toEqual(["stays", "new"]);
    const all = jobs.all();
    jobs.keep(["t1"]);
    list("stays");
    expect(jobs.all()).toBe(all);
  });

  it("open nothing while their tab is on its way, and again when it stays", () => {
    const jobs = new TabJobs();
    jobs.taskStarted("t1", "task");
    expect(jobs.handOver("t1")).toEqual([{ id: "task", isAwaited: true }]);
    expect(jobs.awaited.size).toBe(0);
    jobs.stay("t1");
    expect([...jobs.awaited.keys()]).toEqual(["task"]);
  });
});
