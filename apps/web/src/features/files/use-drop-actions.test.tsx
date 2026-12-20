// @vitest-environment happy-dom
import type { VfsPathDto } from "@fdash/contracts";
import type { CoreClient } from "@fdash/web-core";
import { act, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHookWithApp } from "../../test-support/render.tsx";
import { useDropActions } from "./use-drop-actions.ts";
import type { FileActionEvents } from "./use-file-actions.ts";

afterEach(cleanup);

const dst: VfsPathDto = { rootId: "work", segments: ["dst"] };
const items = [{ path: { rootId: "work", segments: ["src", "a.txt"] }, displayName: "a.txt" }];
const plan = { id: "p1", title: "t", operations: [], conflictPolicy: "ask", requiresConfirmation: false };
const job = { id: "j1", label: 'Copy "a.txt"', status: "queued" };

function events(): FileActionEvents & { readonly log: string[] } {
  const log: string[] = [];
  return {
    log,
    onStarted: (label) => void log.push(`started ${label}`),
    onUploading: (count) => void log.push(`uploading ${count}`),
    onUploaded: (outcome, total) => void log.push(`uploaded ${outcome.uploaded}/${total}`),
    onSubmitted: (action) => void log.push(`submitted ${action.kind}`),
    onAbandoned: (action) => void log.push(`abandoned ${action.kind}`),
    onFailed: (error) => void log.push(`failed ${error.message}`),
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
  const uploads = { uploadGroups: vi.fn(async () => true), uploadBusy: () => false };
  const { result } = renderHookWithApp(
    () => useDropActions({ vibrate: () => undefined }, log, clearSelection, uploads),
    client,
  );
  return { result, log, clearSelection };
}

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
