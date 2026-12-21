// @vitest-environment happy-dom
import type { VfsPathDto } from "@fdash/contracts";
import type { ClientResult, CoreClient, Platform, UploadFile } from "@fdash/web-core";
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
  items: [{ path: { rootId: "work", segments: ["src", "a.txt"] }, displayName: "a.txt" }],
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
    onUploading: (count) => void log.push(`uploading ${count}`),
    onUploaded: (outcome, total) =>
      void log.push(`uploaded ${outcome.uploaded}/${total}, ${outcome.errors.length} failed`),
    onSubmitted: (action) => void log.push(`submitted ${action.kind}`),
    onAbandoned: (action) => void log.push(`abandoned ${action.kind}`),
    onFailed: (error) => void log.push(`failed ${error.message}`),
    onUploadBusy: () => void log.push("upload busy"),
  };
}

const platform = (files: readonly UploadFile[]): Platform =>
  ({ pickFiles: async () => files }) as unknown as Platform;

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
    let confirmed: Promise<void> = Promise.resolve();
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
    const stat = vi.fn(async (path: string) =>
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
        kind: "copy",
        sources: [copy.kind === "transfer" ? copy.items[0]?.path : undefined],
        targetDir: out,
        conflictPolicy: "overwrite",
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
    expect(transferPlan).toHaveBeenCalledWith(expect.objectContaining({ targetDir: dst }), expect.anything());
  });

  it("runs one upload at a time and reports how many succeeded and failed (W-9)", async () => {
    const files = [
      { name: "a.txt", size: 1 },
      { name: "b.txt", size: 1 },
      { name: "c.txt", size: 1 },
    ];
    const first = deferred<ClientResult<unknown>>();
    const upload = vi.fn((_dir: string, file: UploadFile) => {
      if (file.name === "a.txt") return first.promise;
      if (file.name === "b.txt")
        return Promise.resolve({ ok: false, error: { kind: "network", message: "offline" } });
      return Promise.resolve({ ok: true, value: {} });
    });
    const pickFiles = vi.fn(async () => files);
    const log = events();
    const { result } = renderHookWithApp(() => useFileActions({ pickFiles } as unknown as Platform, log), {
      upload,
    } as unknown as Partial<CoreClient>);
    await act(async () => result.current.request({ kind: "upload", dir: src }));
    await waitFor(() => expect(result.current.uploading).toBe(3));
    // A second request while uploading does not even open the picker.
    act(() => result.current.request({ kind: "upload", dir: src }));
    expect(pickFiles).toHaveBeenCalledOnce();
    await act(async () => first.resolve({ ok: true, value: {} }));
    await waitFor(() => expect(result.current.uploading).toBeNull());
    expect(upload).toHaveBeenCalledTimes(3);
    expect(log.log).toEqual(["uploading 3", "uploaded 2/3, 1 failed"]);
  });

  it("uploads files that come from elsewhere (shared by another app) on the same one-at-a-time path", async () => {
    const files = [{ name: "shared.jpg", size: 1 }];
    const first = deferred<ClientResult<unknown>>();
    const upload = vi.fn(() => first.promise);
    const log = events();
    const { result } = renderHookWithApp(() => useFileActions(platform([]), log), {
      upload,
    } as unknown as Partial<CoreClient>);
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
    await act(async () => first.resolve({ ok: true, value: {} }));
    expect(await running).toBe(true);
    expect(upload).toHaveBeenCalledExactlyOnceWith("/work/dst", files[0], "fail");
    expect(log.log).toEqual(["uploading 1", "uploaded 1/1, 0 failed"]);
  });

  it("uploads groups into their folders and asks once about existing names in any of them", async () => {
    const upload = vi.fn(async (_dir: string, file: UploadFile, conflict: string) =>
      file.name === "c.txt" && conflict === "fail"
        ? {
            ok: false as const,
            error: { kind: "api" as const, code: "ALREADY_EXISTS" as const, message: "exists" },
          }
        : { ok: true as const, value: {} },
    );
    const log = events();
    const { result } = renderHookWithApp(() => useFileActions(platform([]), log), {
      upload,
    } as unknown as Partial<CoreClient>);
    const sub = { ...src, segments: [...src.segments, "sub"] };
    await act(async () => {
      await result.current.uploadGroups([
        { dir: src, files: [{ name: "c.txt", size: 1 }] },
        {
          dir: sub,
          files: [
            { name: "c.txt", size: 1 },
            { name: "e.txt", size: 1 },
          ],
        },
      ]);
    });
    await waitFor(() =>
      expect(result.current.dialog).toMatchObject({
        kind: "uploadConflict",
        files: [{ name: "c.txt" }, { name: "c.txt" }],
      }),
    );
    act(() => result.current.resolveUploads("overwrite"));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(5));
    expect(upload.mock.calls.slice(3).map((call) => `${call[0]} ${call[1].name} ${call[2]}`)).toEqual([
      "/work/src c.txt overwrite",
      "/work/src/sub c.txt overwrite",
    ]);
    expect(log.log.slice(0, 2)).toEqual(["uploading 3", "uploaded 1/3, 0 failed"]);
  });

  it("asks about existing names and uploads them as chosen", async () => {
    const upload = vi.fn(async (_dir: string, file: UploadFile, conflict: string) =>
      file.name === "c.txt" && conflict === "fail"
        ? {
            ok: false as const,
            error: { kind: "api" as const, code: "ALREADY_EXISTS" as const, message: "exists" },
          }
        : { ok: true as const, value: {} },
    );
    const log = events();
    const { result } = renderHookWithApp(
      () =>
        useFileActions(
          platform([
            { name: "c.txt", size: 1 },
            { name: "d.txt", size: 1 },
          ]),
          log,
        ),
      { upload } as unknown as Partial<CoreClient>,
    );
    await act(async () => result.current.request({ kind: "upload", dir: src }));
    await waitFor(() => expect(result.current.dialog).toMatchObject({ kind: "uploadConflict" }));
    act(() => result.current.resolveUploads("rename"));
    // The question closes at once; the upload runs in the background.
    expect(result.current.dialog).toBeNull();
    await waitFor(() => expect(result.current.uploading).toBeNull());
    expect(upload.mock.calls.map((call) => `${call[1].name} ${call[2]}`)).toEqual([
      "c.txt fail",
      "d.txt fail",
      "c.txt rename",
    ]);
    expect(log.log).toEqual([
      "uploading 2",
      "uploaded 1/2, 0 failed",
      "uploading 1",
      "uploaded 1/1, 0 failed",
    ]);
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
    let confirmed: Promise<void> = Promise.resolve();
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
      item: { path: { rootId: "work", segments: ["src", "a.txt"] }, displayName: "a.txt" },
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

  it("keeps an open dialog when a background upload ends and asks about its names afterwards (R-W2)", async () => {
    const first = deferred<ClientResult<unknown>>();
    const upload = vi.fn((_dir: string, file: UploadFile, conflict: string) =>
      file.name === "c.txt" && conflict === "fail"
        ? first.promise
        : Promise.resolve({ ok: true as const, value: {} }),
    );
    const log = events();
    const mkdir: DialogAction = { kind: "mkdir", parent: src };
    let other = false;
    const { result, rerender } = renderHookWithApp(
      () => useFileActions(platform([{ name: "c.txt", size: 1 }]), log, other),
      { upload } as unknown as Partial<CoreClient>,
    );
    await act(async () => result.current.request({ kind: "upload", dir: src }));
    await waitFor(() => expect(result.current.uploading).toBe(1));
    act(() => result.current.request(mkdir));
    const opened = result.current.dialog;
    await act(async () =>
      first.resolve({ ok: false, error: { kind: "api", code: "ALREADY_EXISTS", message: "exists" } }),
    );
    await waitFor(() => expect(result.current.uploading).toBeNull());
    // The upload ended: the New folder dialog is untouched, and the upload command waits for the answer.
    expect(result.current.dialog).toBe(opened);
    expect(result.current.uploadAsked).toBe(true);
    // Another dialog of the app opens: the question still waits.
    other = true;
    act(() => result.current.close());
    rerender();
    expect(result.current.dialog).toBeNull();
    // Answers while hidden are ignored.
    act(() => result.current.resolveUploads("overwrite"));
    expect(upload).toHaveBeenCalledOnce();
    other = false;
    rerender();
    expect(result.current.dialog).toMatchObject({ kind: "uploadConflict", files: [{ name: "c.txt" }] });
    act(() => result.current.resolveUploads("overwrite"));
    expect(result.current.dialog).toBeNull();
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
    expect(upload.mock.calls[1]?.[2]).toBe("overwrite");
  });
});
