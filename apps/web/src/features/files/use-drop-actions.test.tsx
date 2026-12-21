// @vitest-environment happy-dom
import type { VfsPathDto } from "@fdash/contracts";
import type { CoreClient, Platform } from "@fdash/web-core";
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHookWithApp } from "../../test-support/render.tsx";
import type { DroppedItems } from "../drag/drag-environment.ts";
import { useDropActions } from "./use-drop-actions.ts";
import { type FileActionEvents, useFileActions } from "./use-file-actions.ts";

afterEach(cleanup);

const dst: VfsPathDto = { rootId: "work", segments: ["dst"] };
const items = [{ path: { rootId: "work", segments: ["src", "a.txt"] }, displayName: "a.txt" }];
const plan = { id: "p1", title: "t", operations: [], conflictPolicy: "ask", requiresConfirmation: false };
const job = { id: "j1", label: { kind: "text", text: 'Copy "a.txt"' }, status: "queued" };

function events(): FileActionEvents & { readonly log: string[] } {
  const log: string[] = [];
  return {
    log,
    onStarted: (label) => void log.push(`started ${label.kind === "text" ? label.text : label.kind}`),
    onUploading: (count) => void log.push(`uploading ${count}`),
    onUploaded: (report, total) =>
      void log.push(`uploaded ${report.uploaded}/${total}, ${report.unreadable.length} unreadable`),
    onSubmitted: (action) => void log.push(`submitted ${action.kind}`),
    onAbandoned: (action) => void log.push(`abandoned ${action.kind}`),
    onFailed: (error) => void log.push(`failed ${error.message}`),
    onUploadBusy: () => void log.push("upload busy"),
  };
}

const transferClient = {
  transferPlan: vi.fn(async () => ({ ok: true, value: plan })),
  submitJob: vi.fn(async () => ({ ok: true, value: job })),
  discardPlan: vi.fn(async () => ({ ok: true, value: null })),
} as unknown as Partial<CoreClient>;

function render(client: Partial<CoreClient>) {
  const log = events();
  const clearSelection = vi.fn();
  const platform = { vibrate: () => undefined } as unknown as Platform;
  const { result } = renderHookWithApp(() => {
    const files = useFileActions(platform, log);
    return { ...useDropActions(platform, log, clearSelection, files), uploading: files.uploading };
  }, client);
  return { result, log, clearSelection };
}

/** A promise the test settles. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const file = (name: string) => new File([name], name);
const dropped = (...names: string[]): DroppedItems => ({
  files: names.map((name) => ({ folders: [], file: file(name) })),
  folders: [],
  unreadable: [],
});

function uploadClient(overrides: Record<string, unknown> = {}) {
  const upload = vi.fn(async (_dir: string, uploaded: File) => ({
    ok: true,
    value: { name: uploaded.name },
  }));
  const client = {
    upload,
    foldersPlan: vi.fn(async () => ({ ok: true, value: plan })),
    submitJob: vi.fn(async () => ({ ok: true, value: job })),
    getJob: vi.fn(async () => ({ ok: true, value: { ...job, status: "succeeded" } })),
    discardPlan: vi.fn(async () => ({ ok: true, value: null })),
    ...overrides,
  } as unknown as Partial<CoreClient>;
  return { client, upload };
}

const uploadedNames = (upload: ReturnType<typeof uploadClient>["upload"]) =>
  upload.mock.calls.map(([, uploaded]) => uploaded.name);

describe("useDropActions: uploadDropped", () => {
  it("refuses a second drop while the first is still read, with a notice; the first uploads", async () => {
    const { client, upload } = uploadClient();
    const { result, log } = render(client);
    const first = deferred<DroppedItems>();
    act(() => result.current.uploadDropped(dst, first.promise));
    // The Upload command counts it as running before a file is known.
    expect(result.current.uploading).toBe(0);
    act(() => result.current.uploadDropped(dst, Promise.resolve(dropped("second.txt"))));
    expect(log.log).toEqual(["upload busy"]);
    await act(async () => first.resolve(dropped("first.txt")));
    await waitFor(() => expect(log.log).toContain("uploaded 1/1, 0 unreadable"));
    expect(uploadedNames(upload)).toEqual(["first.txt"]);
    // Once it is done, the next drop is taken.
    act(() => result.current.uploadDropped(dst, Promise.resolve(dropped("third.txt"))));
    await waitFor(() => expect(uploadedNames(upload)).toEqual(["first.txt", "third.txt"]));
  });

  it("reports items that could not be read with the upload of the others", async () => {
    const { client, upload } = uploadClient();
    const { result, log } = render(client);
    const items = { ...dropped("ok.txt"), unreadable: ["photos/locked.jpg"] };
    act(() => result.current.uploadDropped(dst, Promise.resolve(items)));
    await waitFor(() => expect(log.log).toEqual(["uploading 2", "uploaded 1/2, 1 unreadable"]));
    expect(uploadedNames(upload)).toEqual(["ok.txt"]);
  });

  it("reports folders that cannot be created, uploads nothing, and frees the upload", async () => {
    const conflict = { kind: "api", code: "ALREADY_EXISTS", message: "not a folder" };
    const { client, upload } = uploadClient({
      foldersPlan: vi.fn(async () => ({ ok: false, error: conflict })),
    });
    const { result, log } = render(client);
    const items = { files: [{ folders: ["notes.txt"], file: file("a.txt") }], folders: [], unreadable: [] };
    act(() => result.current.uploadDropped(dst, Promise.resolve(items)));
    await waitFor(() => expect(log.log).toEqual(["failed not a folder"]));
    expect(upload).not.toHaveBeenCalled();
    act(() => result.current.uploadDropped(dst, Promise.resolve(dropped("next.txt"))));
    await waitFor(() => expect(uploadedNames(upload)).toEqual(["next.txt"]));
  });

  it("reports a drop whose reading failed after all, and frees the upload", async () => {
    const { client, upload } = uploadClient();
    const { result, log } = render(client);
    act(() => result.current.uploadDropped(dst, Promise.reject(new Error("unreadable"))));
    await waitFor(() => expect(log.log).toEqual(["failed Error: unreadable"]));
    act(() => result.current.uploadDropped(dst, Promise.resolve(dropped("next.txt"))));
    await waitFor(() => expect(uploadedNames(upload)).toEqual(["next.txt"]));
  });
});

describe("useDropActions: transferNow", () => {
  it("clears the dragged selection of its source tab by id once the job started", async () => {
    const { result, log, clearSelection } = render(transferClient);
    await act(() => result.current.transferNow({ items, targetDir: dst, mode: "copy", selectionOf: "l1" }));
    expect(clearSelection).toHaveBeenCalledExactlyOnceWith("l1");
    expect(log.log).toEqual(['started Copy "a.txt"']);
  });

  it("keeps the selection when a row outside it was dragged alone", async () => {
    const { result, log, clearSelection } = render(transferClient);
    await act(() => result.current.transferNow({ items, targetDir: dst, mode: "move", selectionOf: null }));
    expect(clearSelection).not.toHaveBeenCalled();
    expect(log.log).toEqual(['started Copy "a.txt"']);
  });

  it("reports a job that could not start and keeps the selection", async () => {
    const failing = {
      ...transferClient,
      transferPlan: vi.fn(async () => ({ ok: false, error: { kind: "network", message: "offline" } })),
    } as unknown as Partial<CoreClient>;
    const { result, log, clearSelection } = render(failing);
    await act(() => result.current.transferNow({ items, targetDir: dst, mode: "copy", selectionOf: "l1" }));
    expect(clearSelection).not.toHaveBeenCalled();
    expect(log.log).toEqual(["failed offline"]);
  });
});
