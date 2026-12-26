import type { JobDto } from "@fdash-app/contracts";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { applySignal, jobsQueryKey, rememberJob, rememberStarted } from "./use-jobs.ts";

const job = (id: string, status: JobDto["status"]): JobDto => ({
  id,
  kind: "plan",
  status,
  label: { kind: "text", text: id },
  progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
  createdAt: 1,
  attempt: 1,
});

function setup() {
  const queryClient = new QueryClient();
  queryClient.setQueryData(jobsQueryKey, [job("a", "running")]);
  queryClient.setQueryData(["listing", "/media"], { entries: [] });
  queryClient.setQueryData(["settings"], { revision: 3, settings: {} });
  const stale = (key: readonly unknown[]) => queryClient.getQueryState(key)?.isInvalidated === true;
  return { queryClient, stale };
}

describe("live job state", () => {
  it("patches the job list from events and refreshes listings when a job ends", () => {
    const { queryClient, stale } = setup();
    applySignal(queryClient, {
      type: "event",
      message: { seq: 1, type: "job.updated", version: 7, payload: { job: job("b", "queued") } },
    });
    expect(queryClient.getQueryData<JobDto[]>(jobsQueryKey)?.map((j) => j.id)).toEqual(["a", "b"]);
    expect(stale(["listing", "/media"])).toBe(false);
    applySignal(queryClient, {
      type: "event",
      message: { seq: 2, type: "job.updated", version: 7, payload: { job: job("a", "succeeded") } },
    });
    expect(stale(["listing", "/media"])).toBe(true);
  });

  it("reloads settings only when a newer revision is announced, and everything on resync", () => {
    const { queryClient, stale } = setup();
    applySignal(queryClient, {
      type: "event",
      message: { seq: 1, type: "settings.changed", version: 1, payload: { revision: 3 } },
    });
    expect(stale(["settings"])).toBe(false);
    applySignal(queryClient, {
      type: "event",
      message: { seq: 2, type: "settings.changed", version: 1, payload: { revision: 4 } },
    });
    expect(stale(["settings"])).toBe(true);
    applySignal(queryClient, { type: "resync" });
    expect(stale(jobsQueryKey)).toBe(true);
  });

  it("reloads a plugin's settings only when a newer revision is announced", () => {
    const { queryClient, stale } = setup();
    const key = ["plugins", "text-viewer", "settings"];
    queryClient.setQueryData(key, { revision: 3 });
    const announce = (pluginId: string, revision: number) =>
      applySignal(queryClient, {
        type: "event",
        message: { seq: 1, type: "plugin.settings.changed", version: 1, payload: { pluginId, revision } },
      });
    announce("text-viewer", 3);
    announce("image-viewer", 9);
    expect(stale(key)).toBe(false);
    announce("text-viewer", 4);
    expect(stale(key)).toBe(true);
  });

  it("keeps the restart state from its event and reloads it with the plugins and after a resync", () => {
    const { queryClient, stale } = setup();
    const state = { status: "idle", pendingChanges: true, runningJobs: 0, startId: "s1" } as const;
    queryClient.setQueryData(["plugins"], []);
    applySignal(queryClient, {
      type: "event",
      message: { seq: 1, type: "system.restart", version: 1, payload: { state } },
    });
    expect(queryClient.getQueryData(["restart"])).toEqual(state);
    applySignal(queryClient, {
      type: "event",
      message: { seq: 2, type: "plugins.changed", version: 1, payload: {} },
    });
    expect(stale(["plugins"])).toBe(true);
    expect(stale(["restart"])).toBe(true);
    queryClient.setQueryData(["restart"], state);
    applySignal(queryClient, { type: "resync" });
    expect(stale(["restart"])).toBe(true);
  });

  it("reloads per-user data of a key when a newer document revision or an item change is announced", () => {
    const { queryClient, stale } = setup();
    queryClient.setQueryData(["userData", "notes"], { revision: 2, value: [] });
    queryClient.setQueryData(["userData", "sets"], []);
    const changed = (payload: { key: string; id?: string; revision?: number }, seq: number) =>
      applySignal(queryClient, {
        type: "event",
        message: { seq, type: "userData.changed", version: 1, payload },
      });
    changed({ key: "notes", revision: 2 }, 1);
    expect(stale(["userData", "notes"])).toBe(false);
    changed({ key: "sets", id: "a", revision: 5 }, 2);
    expect(stale(["userData", "sets"])).toBe(true);
    expect(stale(["userData", "notes"])).toBe(false);
    changed({ key: "notes", revision: 3 }, 3);
    expect(stale(["userData", "notes"])).toBe(true);
  });

  it("adds a job returned by a request, but never replaces the state its events set", () => {
    const { queryClient } = setup();
    rememberJob(queryClient, job("c", "queued"));
    applySignal(queryClient, {
      type: "event",
      message: { seq: 1, type: "job.updated", version: 7, payload: { job: job("c", "succeeded") } },
    });
    // The reply to an earlier request arrives after the job finished.
    rememberJob(queryClient, job("c", "running"));
    expect(queryClient.getQueryData<JobDto[]>(jobsQueryKey)?.map((j) => [j.id, j.status])).toEqual([
      ["a", "running"],
      ["c", "succeeded"],
    ]);
  });

  it("announces the start of a job a reply returned, but not once the job is known to have ended", () => {
    const { queryClient } = setup();
    const announced: string[] = [];
    const started = (id: string) =>
      rememberStarted(queryClient, job(id, "running"), () => announced.push(id));
    started("c");
    applySignal(queryClient, {
      type: "event",
      message: { seq: 1, type: "job.updated", version: 7, payload: { job: job("d", "succeeded") } },
    });
    // Its reply is read only after the event that it ended.
    started("d");
    expect(announced).toEqual(["c"]);
  });

  it("replaces a listed job waiting for Start with the reply that started it, in place", () => {
    const { queryClient } = setup();
    rememberJob(queryClient, job("d", "draft"));
    rememberJob(queryClient, job("d", "running"));
    // A reply never takes a job back to waiting.
    rememberJob(queryClient, job("d", "draft"));
    expect(queryClient.getQueryData<JobDto[]>(jobsQueryKey)?.map((j) => [j.id, j.status])).toEqual([
      ["a", "running"],
      ["d", "running"],
    ]);
  });

  it("asks for the list again when an event arrives while it is being loaded", async () => {
    const { queryClient } = setup();
    // The server's state: what each list request answers.
    let serverJobs = [job("a", "running")];
    const answers: (() => void)[] = [];
    const observer = new QueryObserver(queryClient, {
      queryKey: jobsQueryKey,
      queryFn: () =>
        new Promise<JobDto[]>((resolve) => {
          const snapshot = serverJobs;
          answers.push(() => resolve(snapshot));
        }),
      staleTime: Number.POSITIVE_INFINITY,
    });
    const stop = observer.subscribe(() => undefined);
    void observer.refetch();
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    // The job finishes while the first request is on its way with the older state.
    serverJobs = [job("a", "succeeded")];
    applySignal(queryClient, {
      type: "event",
      message: { seq: 1, type: "job.updated", version: 7, payload: { job: job("a", "succeeded") } },
    });
    answers[0]?.();
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[1]?.();
    await vi.waitFor(() =>
      expect(queryClient.getQueryData<JobDto[]>(jobsQueryKey)?.map((j) => j.status)).toEqual(["succeeded"]),
    );
    stop();
  });
});
