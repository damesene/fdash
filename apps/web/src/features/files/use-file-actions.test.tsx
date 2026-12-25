// @vitest-environment happy-dom
import type { VfsPathDto } from "@fdash-app/contracts";
import type { ClientResult, CoreClient, CoreSignal, Platform, UploadFile } from "@fdash-app/web-core";
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHookWithApp } from "../../test-support/render.tsx";
import type { DialogAction } from "./file-actions.ts";
import { type FileActionEvents, useFileActions } from "./use-file-actions.ts";

afterEach(cleanup);

const src: VfsPathDto = { rootId: "work", segments: ["src"] };
const dst: VfsPathDto = { rootId: "work", segments: ["dst"] };
const copy: DialogAction = {
  kind: "transfer",
  mode: "copy",
  items: [{ path: { rootId: "work", segments: ["src", "a.txt"] }, displayName: "a.txt", kind: "file" }],
  targetDir: dst,
};
const plan = {
  id: "p1",
  title: "t",
  operations: [],
  conflictPolicy: "ask",
  requiresConfirmation: false,
  expiresAt: 9,
};
const job = { id: "j1", label: { kind: "text", text: 'Copy "a.txt"' }, status: "queued" };

/** A promise the test settles. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function events(): FileActionEvents & { readonly log: string[] } {
  const log: string[] = [];
  return {
    log,
    onStarted: (label) => void log.push(`started ${label.kind === "text" ? label.text : label.kind}`),
    onUnreadable: (paths) => void log.push(`unreadable ${paths.join(", ")}`),
    onUploadFailed: (error) => void log.push(`upload failed ${error.message}`),
    onSubmitted: (action) => void log.push(`submitted ${action.kind}`),
    onAbandoned: (action) => void log.push(`abandoned ${action.kind}`),
    onFailed: (error) => void log.push(`failed ${error.message}`),
    onUploadBusy: () => void log.push("upload busy"),
    onUploadTooLarge: (name, maxBytes) => void log.push(`upload too large ${name ?? "?"} ${maxBytes}`),
  };
}

const platform = (files: readonly UploadFile[]): Platform =>
  ({ pickFiles: async () => files }) as unknown as Platform;

const uploadJob = (status = "running") => ({
  id: "u1",
  kind: "upload",
  status,
  label: { kind: "upload", items: { names: [], count: 1 }, target: src },
  progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
  createdAt: 1,
  attempt: 1,
});

type CreateBody = { files: { path: string[] }[]; conflictPolicy: string; targetDir: VfsPathDto };

/**
 * A core for uploads: `create` answers each `POST /jobs/upload` (default: started), `send` each
 * file (default: received); `emit` sends a live event to the subscribed listeners.
 */
function uploadCore(
  options: {
    readonly create?: (body: CreateBody) => Promise<ClientResult<unknown>>;
    readonly send?: (index: number, file: UploadFile, signal: AbortSignal) => Promise<ClientResult<unknown>>;
    /** The upload limit `GET /me` answers; without it `me` is never answered. */
    readonly maxUploadFileBytes?: number;
  } = {},
) {
  const listeners = new Set<(signal: CoreSignal) => void>();
  let meCalls = 0;
  const created: CreateBody[] = [];
  const sent: string[] = [];
  const client = {
    createUploadJob: vi.fn(async ({ body }: { body: CreateBody }) => {
      created.push(body);
      return options.create?.(body) ?? { ok: true, value: { outcome: "started", job: uploadJob() } };
    }),
    sendUploadFile: vi.fn(
      async (id: string, index: number, file: UploadFile, call: { signal: AbortSignal }) => {
        sent.push(`${id} ${index} ${file.name}`);
        return options.send?.(index, file, call.signal) ?? { ok: true, value: { job: uploadJob() } };
      },
    ),
    cancelJob: vi.fn(async () => ({ ok: true, value: uploadJob("cancelled") })),
    me: () => {
      meCalls += 1;
      const max = options.maxUploadFileBytes;
      if (max === undefined) return new Promise(() => undefined);
      return Promise.resolve({
        ok: true,
        value: { id: "owner", displayName: "Owner", limits: { maxUploadFileBytes: max } },
      });
    },
    subscribe: (listener: (signal: CoreSignal) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const emit = (message: unknown) => {
    for (const listener of listeners) listener({ type: "event", message } as CoreSignal);
  };
  return {
    client: client as unknown as Partial<CoreClient>,
    created,
    sent,
    emit,
    listeners,
    meCalls: () => meCalls,
  };
}

const exists = (files: number[]): Promise<ClientResult<unknown>> =>
  Promise.resolve({ ok: true, value: { outcome: "exists", files } });

describe("useFileActions", () => {
  it("keeps the dialog open while its request runs and shows how it ends (W-3)", async () => {
    const answer = deferred<ClientResult<unknown>>();
    const client: Partial<CoreClient> = {
      transferPlan: vi.fn(() => answer.promise) as unknown as CoreClient["transferPlan"],
      discardPlan: vi.fn(async () => ({ ok: true as const, value: null })),
    };
    const log = events();
    const { result } = renderHookWithApp(() => useFileActions(platform([]), log), client);
    act(() => result.current.request(copy));
    let confirmed: Promise<boolean> = Promise.resolve(false);
    act(() => {
      confirmed = result.current.confirm({ conflictPolicy: "ask", targetText: "/work/dst" });
    });
    await waitFor(() => expect(result.current.dialog).toMatchObject({ kind: "action", busy: true }));
    await act(async () => {
      answer.resolve({
        ok: false,
        error: {
          kind: "api",
          code: "VALIDATION_ERROR",
          message: "The plan is not valid",
          details: { issues: [{ code: "CYCLE" }] },
        },
      });
      await confirmed;
    });
    expect(result.current.dialog).toMatchObject({
      kind: "action",
      busy: false,
      error: { kind: "core", error: { code: "VALIDATION_ERROR" } },
    });
    // Idle again: closing works.
    act(() => result.current.close());
    expect(result.current.dialog).toBeNull();
    expect(log.log).toEqual([]);
  });

  it("resolves an edited target, refuses the items' own folder and submits to the typed one (W-6)", async () => {
    const out: VfsPathDto = { rootId: "work", segments: ["out"] };
    const stat = vi.fn(async ({ query: { path } }: { query: { path: string } }) =>
      path === "/work/src"
        ? { ok: true as const, value: { kind: "directory", path: src } }
        : path === "/work/out"
          ? { ok: true as const, value: { kind: "directory", path: out } }
          : { ok: true as const, value: { kind: "file", path: { ...src, segments: ["src", "a.txt"] } } },
    );
    const transferPlan = vi.fn(async () => ({ ok: true as const, value: plan }));
    const client = {
      stat,
      transferPlan,
      submitJob: vi.fn(async () => ({ ok: true as const, value: job })),
      discardPlan: vi.fn(async () => ({ ok: true as const, value: null })),
    } as unknown as Partial<CoreClient>;
    const log = events();
    const { result } = renderHookWithApp(() => useFileActions(platform([]), log), client);
    act(() => result.current.request(copy));

    await act(() => result.current.confirm({ conflictPolicy: "ask", targetText: "/work/src/a.txt" }));
    expect(result.current.dialog).toMatchObject({
      error: { kind: "targetNotFolder", path: "/work/src/a.txt" },
    });
    await act(() => result.current.confirm({ conflictPolicy: "ask", targetText: "/work/src" }));
    expect(result.current.dialog).toMatchObject({ error: { kind: "sameFolder" } });
    expect(transferPlan).not.toHaveBeenCalled();

    await act(() => result.current.confirm({ conflictPolicy: "overwrite", targetText: " /work/out " }));
    expect(transferPlan).toHaveBeenCalledWith(
      {
        body: {
          kind: "copy",
          sources: [copy.kind === "transfer" ? copy.items[0]?.path : undefined],
          targetDir: out,
          conflictPolicy: "overwrite",
        },
      },
      expect.anything(),
    );
    expect(result.current.dialog).toBeNull();
    expect(log.log).toEqual(["submitted transfer", 'started Copy "a.txt"']);
  });

  it("does not ask the core about an unchanged target", async () => {
    const stat = vi.fn();
    const transferPlan = vi.fn(async () => ({ ok: true as const, value: plan }));
    const client = {
      stat,
      transferPlan,
      submitJob: vi.fn(async () => ({ ok: true as const, value: job })),
    } as unknown as Partial<CoreClient>;
    const { result } = renderHookWithApp(() => useFileActions(platform([]), events()), client);
    act(() => result.current.request(copy));
    await act(() => result.current.confirm({ conflictPolicy: "ask", targetText: "/work/dst" }));
    expect(stat).not.toHaveBeenCalled();
    expect(transferPlan.mock.calls[0]).toMatchObject([{ body: { targetDir: dst } }, {}]);
  });

  it("runs one upload at a time as one job and sends its files in order (W-9, ADR-0029)", async () => {
    const files = [
      { name: "a.txt", size: 1 },
      { name: "b.txt", size: 1 },
      { name: "c.txt", size: 1 },
    ];
    const first = deferred<ClientResult<unknown>>();
    const core = uploadCore({
      send: (index) =>
        index === 0 ? first.promise : Promise.resolve({ ok: true, value: { job: uploadJob() } }),
    });
    const pickFiles = vi.fn(async () => files);
    const log = events();
    const { result } = renderHookWithApp(
      () => useFileActions({ pickFiles } as unknown as Platform, log),
      core.client,
    );
    await act(async () => result.current.request({ kind: "upload", dir: src }));
    await waitFor(() => expect(result.current.uploading).toBe(3));
    // A second request while uploading does not even open the picker.
    act(() => result.current.request({ kind: "upload", dir: src }));
    expect(pickFiles).toHaveBeenCalledOnce();
    await act(async () => first.resolve({ ok: true, value: { job: uploadJob() } }));
    await waitFor(() => expect(result.current.uploading).toBeNull());
    expect(core.created).toEqual([
      {
        targetDir: src,
        files: [
          { path: ["a.txt"], size: 1 },
          { path: ["b.txt"], size: 1 },
          { path: ["c.txt"], size: 1 },
        ],
        folders: [],
        conflictPolicy: "ask",
      },
    ]);
    expect(core.sent).toEqual(["u1 0 a.txt", "u1 1 b.txt", "u1 2 c.txt"]);
    // The job's start is said like any job's; its end is announced from the job list.
    expect(log.log).toEqual(["started upload"]);
  });

  it("uploads files that come from elsewhere (shared by another app) on the same one-at-a-time path", async () => {
    const files = [{ name: "shared.jpg", size: 1 }];
    const first = deferred<ClientResult<unknown>>();
    const core = uploadCore({ send: () => first.promise });
    const log = events();
    const { result } = renderHookWithApp(() => useFileActions(platform([]), log), core.client);
    let running: Promise<boolean> = Promise.resolve(false);
    act(() => {
      running = result.current.upload(dst, files);
    });
    await waitFor(() => expect(result.current.uploading).toBe(1));
    // While one upload runs, another cannot start.
    let second = true;
    await act(async () => {
      second = await result.current.upload(dst, files);
    });
    expect(second).toBe(false);
    await act(async () => first.resolve({ ok: true, value: { job: uploadJob("succeeded") } }));
    expect(await running).toBe(true);
    expect(core.created.map((body) => body.targetDir)).toEqual([dst]);
    expect(core.sent).toEqual(["u1 0 shared.jpg"]);
  });

  it("asks about existing names before the job starts, then starts it as chosen", async () => {
    const core = uploadCore({
      create: (body) =>
        body.conflictPolicy === "ask"
          ? exists([0])
          : Promise.resolve({ ok: true, value: { outcome: "started", job: uploadJob() } }),
    });
    const log = events();
    const picked = [
      { name: "c.txt", size: 1 },
      { name: "d.txt", size: 1 },
    ];
    const { result } = renderHookWithApp(() => useFileActions(platform(picked), log), core.client);
    await act(async () => result.current.request({ kind: "upload", dir: src }));
    await waitFor(() =>
      expect(result.current.dialog).toMatchObject({ kind: "uploadConflict", files: [{ name: "c.txt" }] }),
    );
    // Nothing was sent before the user answered.
    expect(core.sent).toEqual([]);
    act(() => result.current.resolveUploads("rename"));
    // The question closes at once; the upload runs in the background.
    expect(result.current.dialog).toBeNull();
    await waitFor(() => expect(core.sent).toEqual(["u1 0 c.txt", "u1 1 d.txt"]));
    expect(core.created.map((body) => body.conflictPolicy)).toEqual(["ask", "rename"]);
  });

  it("leaves the existing files out when the user skips them", async () => {
    const core = uploadCore({
      create: (body) =>
        body.files.some((file) => file.path[0] === "c.txt")
          ? exists([0])
          : Promise.resolve({ ok: true, value: { outcome: "started", job: uploadJob() } }),
    });
    const picked = [
      { name: "c.txt", size: 1 },
      { name: "d.txt", size: 1 },
    ];
    const { result } = renderHookWithApp(() => useFileActions(platform(picked), events()), core.client);
    await act(async () => result.current.request({ kind: "upload", dir: src }));
    await waitFor(() => expect(result.current.dialog).toMatchObject({ kind: "uploadConflict" }));
    act(() => result.current.resolveUploads("skip"));
    await waitFor(() => expect(core.sent).toEqual(["u1 0 d.txt"]));
    expect(core.created[1]?.files).toEqual([{ path: ["d.txt"], size: 1 }]);
  });

  it("refuses a file larger than the server's limit before anything is sent, naming it and the limit", async () => {
    const core = uploadCore({ maxUploadFileBytes: 100 });
    const log = events();
    const picked = [
      { name: "small.txt", size: 100 },
      { name: "huge.iso", size: 101 },
    ];
    const { result } = renderHookWithApp(() => useFileActions(platform(picked), log), core.client);
    // The limit comes with `GET /me`, asked when the hook starts; let its answer arrive.
    await waitFor(() => expect(core.meCalls()).toBe(1));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await act(async () => result.current.request({ kind: "upload", dir: src }));
    await waitFor(() => expect(log.log).toEqual(["upload too large huge.iso 100"]));
    expect(core.created).toEqual([]);
    expect(core.sent).toEqual([]);
    expect(result.current.uploading).toBeNull();
  });

  it("says the server's limit when the server refuses a file too large", async () => {
    const core = uploadCore({
      create: () =>
        Promise.resolve({
          ok: false,
          error: {
            kind: "api",
            code: "VALIDATION_ERROR",
            message: "The file is larger than uploads allow",
            details: { reason: "tooLarge", maxBytes: 50, index: 1 },
          },
        }),
    });
    const log = events();
    const picked = [
      { name: "a.txt", size: 1 },
      { name: "b.bin", size: 60 },
    ];
    const { result } = renderHookWithApp(() => useFileActions(platform(picked), log), core.client);
    await act(async () => result.current.request({ kind: "upload", dir: src }));
    await waitFor(() => expect(log.log).toEqual(["upload too large b.bin 50"]));
    expect(core.sent).toEqual([]);
  });

  it("stops sending at once when the job is cancelled, here or on another device", async () => {
    const first = deferred<ClientResult<unknown>>();
    let firstSignal: AbortSignal | undefined;
    const core = uploadCore({
      send: (index, _file, signal) => {
        if (index !== 0) return Promise.resolve({ ok: true, value: { job: uploadJob() } });
        firstSignal = signal;
        return first.promise;
      },
    });
    const picked = [
      { name: "big.bin", size: 9 },
      { name: "next.bin", size: 1 },
    ];
    const { result } = renderHookWithApp(() => useFileActions(platform(picked), events()), core.client);
    await act(async () => result.current.request({ kind: "upload", dir: src }));
    await waitFor(() => expect(core.sent).toEqual(["u1 0 big.bin"]));
    act(() =>
      core.emit({ seq: 1, type: "job.updated", version: 4, payload: { job: uploadJob("cancelling") } }),
    );
    expect(firstSignal?.aborted).toBe(true);
    await act(async () =>
      first.resolve({ ok: false, error: { kind: "network", message: "Aborted by the caller" } }),
    );
    await waitFor(() => expect(result.current.uploading).toBeNull());
    expect(core.sent).toEqual(["u1 0 big.bin"]);
    expect(core.listeners.size).toBe(0);
  });

  it("lets the user close a dialog whose request never answers, aborts it and ignores its result (R-W1)", async () => {
    let signal: AbortSignal | undefined;
    const answer = deferred<ClientResult<unknown>>();
    const submitJob = vi.fn();
    const client = {
      transferPlan: vi.fn((_body: unknown, options: { signal: AbortSignal }) => {
        signal = options.signal;
        return answer.promise;
      }),
      submitJob,
      discardPlan: vi.fn(async () => ({ ok: true as const, value: null })),
    } as unknown as Partial<CoreClient>;
    const log = events();
    const { result } = renderHookWithApp(() => useFileActions(platform([]), log), client);
    act(() => result.current.request(copy));
    let confirmed: Promise<boolean> = Promise.resolve(false);
    act(() => {
      confirmed = result.current.confirm({ conflictPolicy: "ask", targetText: "/work/dst" });
    });
    await waitFor(() => expect(result.current.dialog).toMatchObject({ kind: "action", busy: true }));
    act(() => result.current.close());
    expect(result.current.dialog).toBeNull();
    expect(signal?.aborted).toBe(true);
    expect(log.log).toEqual(["abandoned transfer"]);

    // A new dialog opens; the late answer of the old request changes nothing and submits nothing.
    const rename: DialogAction = {
      kind: "rename",
      item: { path: { rootId: "work", segments: ["src", "a.txt"] }, displayName: "a.txt", kind: "file" },
    };
    act(() => result.current.request(rename));
    await act(async () => {
      answer.resolve({ ok: true, value: plan });
      await confirmed;
    });
    expect(result.current.dialog).toEqual({ kind: "action", action: rename, busy: false, error: null });
    expect(submitJob).not.toHaveBeenCalled();
    expect(log.log).toEqual(["abandoned transfer"]);
  });

  it("keeps an open dialog when a background upload asks about its names, and asks afterwards (R-W2)", async () => {
    const first = deferred<ClientResult<unknown>>();
    const core = uploadCore({
      create: (body) =>
        body.conflictPolicy === "ask"
          ? first.promise
          : Promise.resolve({ ok: true, value: { outcome: "started", job: uploadJob() } }),
    });
    const log = events();
    const mkdir: DialogAction = { kind: "mkdir", parent: src };
    let other = false;
    const { result, rerender } = renderHookWithApp(
      () => useFileActions(platform([{ name: "c.txt", size: 1 }]), log, other),
      core.client,
    );
    await act(async () => result.current.request({ kind: "upload", dir: src }));
    await waitFor(() => expect(result.current.uploading).toBe(1));
    act(() => result.current.request(mkdir));
    const opened = result.current.dialog;
    await act(async () => first.resolve({ ok: true, value: { outcome: "exists", files: [0] } }));
    await waitFor(() => expect(result.current.uploading).toBeNull());
    // The New folder dialog is untouched, and the upload command waits for the answer.
    expect(result.current.dialog).toBe(opened);
    expect(result.current.uploadAsked).toBe(true);
    // Another dialog of the app opens: the question still waits.
    other = true;
    act(() => result.current.close());
    rerender();
    expect(result.current.dialog).toBeNull();
    // Answers while hidden are ignored.
    act(() => result.current.resolveUploads("overwrite"));
    expect(core.created).toHaveLength(1);
    other = false;
    rerender();
    expect(result.current.dialog).toMatchObject({ kind: "uploadConflict", files: [{ name: "c.txt" }] });
    act(() => result.current.resolveUploads("overwrite"));
    expect(result.current.dialog).toBeNull();
    await waitFor(() => expect(core.sent).toEqual(["u1 0 c.txt"]));
    expect(core.created[1]?.conflictPolicy).toBe("overwrite");
  });
});
