// @vitest-environment happy-dom
import type { VfsPathDto } from "@fdash/contracts";
import type { SharedFilesSource, UploadFile } from "@fdash/web-core";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleShare, useShareTarget } from "./use-share-target.ts";

afterEach(cleanup);

const DIR: VfsPathDto = { rootId: "work", segments: ["inbox"] };
const FILES: readonly UploadFile[] = [
  { name: "a.jpg", size: 3 },
  { name: "b.pdf", size: 5 },
];

function source(pending: string | null, files: readonly UploadFile[] = FILES) {
  const log: string[] = [];
  const fake: SharedFilesSource = {
    pendingShare: () => pending,
    take: async (id) => {
      log.push(`take ${id}`);
      return files;
    },
    discard: async (id) => {
      log.push(`discard ${id}`);
    },
  };
  return { fake, log };
}

describe("handling files shared by another app (brief 11.9)", () => {
  it("asks for a folder, uploads the files there and then removes them", async () => {
    const { fake, log } = source("s1");
    const askFolder = vi.fn(async () => DIR);
    const upload = vi.fn(async () => {
      log.push("upload");
      return true;
    });
    expect(await handleShare(fake, "s1", askFolder, upload)).toBe("uploaded");
    expect(askFolder).toHaveBeenCalledWith(FILES);
    expect(upload).toHaveBeenCalledWith(DIR, FILES);
    expect(log).toEqual(["take s1", "upload", "discard s1"]);
  });

  it("drops the files when the user chooses no folder", async () => {
    const { fake, log } = source("s1");
    const upload = vi.fn(async () => true);
    expect(await handleShare(fake, "s1", async () => null, upload)).toBe("dropped");
    expect(upload).not.toHaveBeenCalled();
    expect(log).toEqual(["take s1", "discard s1"]);
  });

  it("asks nothing when the shared files are gone", async () => {
    const { fake, log } = source("s1", []);
    const askFolder = vi.fn(async () => DIR);
    expect(await handleShare(fake, "s1", askFolder, async () => true)).toBe("empty");
    expect(askFolder).not.toHaveBeenCalled();
    expect(log).toEqual(["take s1", "discard s1"]);
  });

  it("keeps the files when the upload cannot start, so opening the share again retries", async () => {
    const { fake, log } = source("s1");
    expect(
      await handleShare(
        fake,
        "s1",
        async () => DIR,
        async () => false,
      ),
    ).toBe("busy");
    expect(log).toEqual(["take s1"]);
  });

  it("runs once per page load, and not at all without a share", async () => {
    const shared = source("s2");
    const askFolder = vi.fn(async () => DIR);
    const upload = vi.fn(async () => true);
    const { rerender } = renderHook(() => useShareTarget({ source: shared.fake, upload, askFolder }));
    rerender();
    await waitFor(() => expect(shared.log).toEqual(["take s2", "discard s2"]));
    expect(askFolder).toHaveBeenCalledOnce();

    const none = source(null);
    renderHook(() => useShareTarget({ source: none.fake, upload, askFolder }));
    await Promise.resolve();
    expect(none.log).toEqual([]);
  });
});
