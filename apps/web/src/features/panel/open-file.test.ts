import type { PluginDto, VfsPathDto } from "@fdash-app/contracts";
import type { CoreClient } from "@fdash-app/web-core";
import { describe, expect, it, vi } from "vitest";
import { mountFile } from "./open-file.ts";

const zipPlugin: PluginDto = {
  id: "archive-zip",
  name: "ZIP archives",
  version: "1.0.0",
  source: "builtin",
  status: "enabled",
  permissions: { fs: "read", network: [] },
  commands: [],
  vfsProviders: [{ id: "archive-zip.zip", label: "ZIP archive", extensions: [".zip"] }],
};

function fakeClient() {
  const listMountProviders = vi.fn(async () => ({
    ok: true as const,
    value: { onEnter: [{ id: "archive-zip.zip", label: "ZIP archive" }], openAs: [] },
  }));
  const openMount = vi.fn(async (source: VfsPathDto) => ({
    ok: true as const,
    value: {
      root: { path: { rootId: "media", mount: { source, providerId: "archive-zip.zip" }, segments: [] } },
    },
  }));
  return { client: { listMountProviders, openMount } as unknown as CoreClient, listMountProviders };
}

const path = (name: string): VfsPathDto => ({ rootId: "media", segments: ["docs", name] });

describe("mountFile", () => {
  it("opens an ordinary file without asking the core when the plugin list is known", async () => {
    const { client, listMountProviders } = fakeClient();
    const openFolder = vi.fn();
    const opened = await mountFile(client, path("hello.txt"), {
      openFolder,
      fail: vi.fn(),
      plugins: [zipPlugin],
    });
    expect(opened).toBe(false);
    expect(listMountProviders).not.toHaveBeenCalled();
  });

  it("asks the core for a name a provider matches, and before the list is known", async () => {
    const { client, listMountProviders } = fakeClient();
    const openFolder = vi.fn();
    expect(await mountFile(client, path("a.zip"), { openFolder, fail: vi.fn(), plugins: [zipPlugin] })).toBe(
      true,
    );
    expect(await mountFile(client, path("b.txt"), { openFolder, fail: vi.fn(), plugins: undefined })).toBe(
      true,
    );
    expect(listMountProviders).toHaveBeenCalledTimes(2);
    expect(openFolder).toHaveBeenCalledTimes(2);
  });
});
