// @vitest-environment happy-dom
import type { VfsPathDto } from "@fdash-app/contracts";
import type { CoreClient, Platform } from "@fdash-app/web-core";
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHookWithApp } from "../../test-support/render.tsx";
import type { DroppedItems } from "../drag/drag-environment.ts";
import { useDropActions } from "./use-drop-actions.ts";
import { type FileActionEvents, useFileActions } from "./use-file-actions.ts";

afterEach(cleanup);

const dst: VfsPathDto = { rootId: "work", segments: ["dst"] };
const items = [
  { path: { rootId: "work", segments: ["src", "a.txt"] }, displayName: "a.txt", kind: "file" as const },
];
const plan = { id: "p1", title: "t", operations: [], conflictPolicy: "ask", requiresConfirmation: false };
const job = { id: "j1", label: { kind: "text", text: 'Copy "a.txt"' }, status: "queued" };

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

const uploadJob = {
  id: "u1",
  kind: "upload",
  status: "running",
  label: { kind: "upload", items: { names: [], count: 1 }, target: dst },
  progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
  createdAt: 1,
  attempt: 1,
};

/** A core whose uploads start (unless `create` answers otherwise) and take every file. */
function uploadClient(overrides: Record<string, unknown> = {}) {
  const created: { files: { path: string[] }[]; folders: string[][] }[] = [];
  const sent: string[] = [];
  const client = {
    createUploadJob: vi.fn(async ({ body }: { body: (typeof created)[number] }) => {
      created.push(body);
      return { ok: true, value: { outcome: "started", job: uploadJob } };
    }),
    sendUploadFile: vi.fn(async (_id: string, _index: number, uploaded: File) => {
      sent.push(uploaded.name);
      return { ok: true, value: { job: uploadJob } };
    }),
    subscribe: () => () => undefined,
    ...overrides,
  } as unknown as Partial<CoreClient>;
  return { client, created, sent };
}

describe("useDropActions: uploadDropped", () => {
  it("refuses a second drop while the first is still read, with a notice; the first uploads", async () => {
    const { client, sent } = uploadClient();
    const { result, log } = render(client);
    const first = deferred<DroppedItems>();
    act(() => result.current.uploadDropped(dst, first.promise));
    // The Upload command counts it as running before a file is known.
    expect(result.current.uploading).toBe(0);
    act(() => result.current.uploadDropped(dst, Promise.resolve(dropped("second.txt"))));
    expect(log.log).toEqual(["upload busy"]);
    await act(async () => first.resolve(dropped("first.txt")));
    await waitFor(() => expect(sent).toEqual(["first.txt"]));
    await waitFor(() => expect(result.current.uploading).toBeNull());
    expect(log.log).toEqual(["upload busy", "started upload"]);
    // Once it is done, the next drop is taken.
    act(() => result.current.uploadDropped(dst, Promise.resolve(dropped("third.txt"))));
    await waitFor(() => expect(sent).toEqual(["first.txt", "third.txt"]));
  });

  it("uploads a dropped folder tree as one job with its folders", async () => {
    const { client, created, sent } = uploadClient();
    const { result } = render(client);
    const tree: DroppedItems = {
      files: [
        { folders: ["trip"], file: file("a.jpg") },
        { folders: ["trip", "day2"], file: file("b.jpg") },
      ],
      folders: [["trip"], ["trip", "day2"], ["trip", "empty"]],
      unreadable: [],
    };
    act(() => result.current.uploadDropped(dst, Promise.resolve(tree)));
    await waitFor(() => expect(sent).toEqual(["a.jpg", "b.jpg"]));
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      files: [{ path: ["trip", "a.jpg"] }, { path: ["trip", "day2", "b.jpg"] }],
      folders: [["trip"], ["trip", "day2"], ["trip", "empty"]],
    });
  });

  it("reports items that could not be read and uploads the others", async () => {
    const { client, sent } = uploadClient();
    const { result, log } = render(client);
    const items = { ...dropped("ok.txt"), unreadable: ["photos/locked.jpg"] };
    act(() => result.current.uploadDropped(dst, Promise.resolve(items)));
    await waitFor(() => expect(sent).toEqual(["ok.txt"]));
    expect(log.log).toEqual(["unreadable photos/locked.jpg", "started upload"]);
  });

  it("reports an upload that cannot start (a file where a folder goes), uploads nothing, and frees the upload", async () => {
    const conflict = { kind: "api", code: "ALREADY_EXISTS", message: "not a folder" };
    let refuse = true;
    const { client, sent } = uploadClient();
    const create = client.createUploadJob;
    const refusing = {
      ...client,
      createUploadJob: vi.fn(async (...args: unknown[]) =>
        refuse ? { ok: false, error: conflict } : (create as (...a: unknown[]) => unknown)(...args),
      ),
    } as unknown as Partial<CoreClient>;
    const { result, log } = render(refusing);
    const items = { files: [{ folders: ["notes.txt"], file: file("a.txt") }], folders: [], unreadable: [] };
    act(() => result.current.uploadDropped(dst, Promise.resolve(items)));
    await waitFor(() => expect(log.log).toEqual(["upload failed not a folder"]));
    expect(sent).toEqual([]);
    refuse = false;
    await waitFor(() => expect(result.current.uploading).toBeNull());
    act(() => result.current.uploadDropped(dst, Promise.resolve(dropped("next.txt"))));
    await waitFor(() => expect(sent).toEqual(["next.txt"]));
  });

  it("reports a drop whose reading failed after all, and frees the upload", async () => {
    const { client, sent } = uploadClient();
    const { result, log } = render(client);
    act(() => result.current.uploadDropped(dst, Promise.reject(new Error("unreadable"))));
    await waitFor(() => expect(log.log).toEqual(["upload failed Error: unreadable"]));
    act(() => result.current.uploadDropped(dst, Promise.resolve(dropped("next.txt"))));
    await waitFor(() => expect(sent).toEqual(["next.txt"]));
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
