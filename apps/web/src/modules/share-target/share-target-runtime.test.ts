import type { VfsPathDto } from "@fdash-app/contracts";
import type { SharedFilesSource, UploadFile } from "@fdash-app/web-core";
import { describe, expect, it, vi } from "vitest";
import { WorkspaceStore } from "../../features/workspace/workspace-store.ts";
import { testModuleHost } from "../../test-support/module-host.ts";
import type { ModuleHost } from "../web-module.ts";
import { SHARE_TARGET_WEB_MODULE } from "./index.ts";
import { ShareTargetRuntime } from "./share-target-runtime.ts";

const DIR: VfsPathDto = { rootId: "work", segments: ["inbox"] };
const READ_ONLY: VfsPathDto = { rootId: "archive", segments: [] };
const FILES: readonly UploadFile[] = [
  { name: "a.jpg", size: 3 },
  { name: "b.pdf", size: 5 },
];

function shared(pending: string | null) {
  const log: string[] = [];
  const source: SharedFilesSource = {
    pendingShare: () => pending,
    take: async (id) => {
      log.push(`take ${id}`);
      return FILES;
    },
    discard: async (id) => {
      log.push(`discard ${id}`);
    },
  };
  return { source, log };
}

function host(parts: Partial<ModuleHost>): ModuleHost {
  return testModuleHost(new WorkspaceStore(), {
    t: ((key: string, options?: { count?: number }) =>
      `${key} ${String(options?.count)}`) as unknown as ModuleHost["t"],
    isWritable: (path) => path.rootId !== "archive",
    ...parts,
  });
}

describe("the share target module, the app's half (brief 11.9)", () => {
  it("asks for a writable folder in the picker and uploads the shared files there", async () => {
    const { source, log } = shared("s1");
    const pickFolder = vi.fn<ModuleHost["pickFolder"]>(async () => DIR);
    const upload = vi.fn<ModuleHost["upload"]>(async () => true);
    const runtime = new ShareTargetRuntime(host({ sharedFiles: source, pickFolder, upload }));
    expect(await runtime.start()).toBe("uploaded");
    const request = pickFolder.mock.calls[0]?.[0];
    expect(request?.title).toBe("shareTarget.pickerTitle 2");
    expect(request?.canChoose(DIR)).toBe(true);
    expect(request?.canChoose(READ_ONLY)).toBe(false);
    expect(upload).toHaveBeenCalledWith(DIR, FILES);
    expect(log).toEqual(["take s1", "discard s1"]);
  });

  it("discards the shared files when the picker is cancelled", async () => {
    const { source, log } = shared("s1");
    const upload = vi.fn<ModuleHost["upload"]>(async () => true);
    const runtime = new ShareTargetRuntime(host({ sharedFiles: source, upload }));
    expect(await runtime.start()).toBe("dropped");
    expect(upload).not.toHaveBeenCalled();
    expect(log).toEqual(["take s1", "discard s1"]);
  });

  it("handles a share once per page load, and asks nothing without one", async () => {
    const { source, log } = shared("s2");
    const pickFolder = vi.fn<ModuleHost["pickFolder"]>(async () => DIR);
    const instance = SHARE_TARGET_WEB_MODULE.create(host({ sharedFiles: source, pickFolder }));
    instance.start?.();
    instance.start?.();
    await vi.waitFor(() => expect(log).toEqual(["take s2", "discard s2"]));
    expect(pickFolder).toHaveBeenCalledOnce();

    const none = shared(null);
    const runtime = new ShareTargetRuntime(host({ sharedFiles: none.source, pickFolder }));
    expect(await runtime.start()).toBeNull();
    expect(none.log).toEqual([]);
  });
});
