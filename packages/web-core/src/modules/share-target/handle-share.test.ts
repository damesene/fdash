import type { VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it, vi } from "vitest";
import type { UploadFile } from "../../ports/core-client.ts";
import type { SharedFilesSource } from "../../ports/shared-files.ts";
import { composeModules } from "../registry.ts";
import { handleShare } from "./handle-share.ts";
import { SHARE_TARGET_MODULE } from "./share-target-module.ts";

const DIR: VfsPathDto = { rootId: "work", segments: ["inbox"] };
const FILES: readonly UploadFile[] = [
  { name: "a.jpg", size: 3 },
  { name: "b.pdf", size: 5 },
];

function source(files: readonly UploadFile[] = FILES) {
  const log: string[] = [];
  const fake: SharedFilesSource = {
    pendingShare: () => "s1",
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
    const { fake, log } = source();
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
    const { fake, log } = source();
    const upload = vi.fn(async () => true);
    expect(await handleShare(fake, "s1", async () => null, upload)).toBe("dropped");
    expect(upload).not.toHaveBeenCalled();
    expect(log).toEqual(["take s1", "discard s1"]);
  });

  it("asks nothing when the shared files are gone", async () => {
    const { fake, log } = source([]);
    const askFolder = vi.fn(async () => DIR);
    expect(await handleShare(fake, "s1", askFolder, async () => true)).toBe("empty");
    expect(askFolder).not.toHaveBeenCalled();
    expect(log).toEqual(["take s1", "discard s1"]);
  });

  it("keeps the files when the upload cannot start, so opening the share again retries", async () => {
    const { fake, log } = source();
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
});

describe("the share target module", () => {
  it("offers a share target for files in the manifest while on, and nothing while off", () => {
    const on = composeModules({ "share-target": { module: SHARE_TARGET_MODULE, enabled: true } });
    expect(on.webManifest).toEqual({
      share_target: {
        action: "/share-target",
        method: "POST",
        enctype: "multipart/form-data",
        params: { files: [{ name: "files", accept: ["*/*"] }] },
      },
    });
    const off = composeModules({ "share-target": { module: SHARE_TARGET_MODULE, enabled: false } });
    expect(off.webManifest).toEqual({});
  });
});
