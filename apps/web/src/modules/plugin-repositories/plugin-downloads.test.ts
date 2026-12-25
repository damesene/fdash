import type { StagedPluginDto } from "@fdash-app/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceStore } from "../../features/workspace/workspace-store.ts";
import { createI18n } from "../../i18n/i18n.ts";
import { testModuleHost } from "../../test-support/module-host.ts";
import { PluginDownloads } from "./plugin-downloads.ts";

const staged: StagedPluginDto = {
  token: "staged-token-0001",
  plugin: { id: "clock", name: "Clock", version: "1.1.0", permissions: { fs: "none", network: [] } },
  expiresAt: 2_000,
};
const download = { key: "main clock", repositoryId: "main", pluginId: "clock", version: "1.1.0" };

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterEach(() => vi.useRealTimers());

/** The downloads after the package arrived at this time. */
async function downloadedAt(now: number) {
  vi.setSystemTime(now);
  const client = { downloadPlugin: async () => ({ ok: true, value: staged }) as const };
  const downloads = new PluginDownloads(testModuleHost(new WorkspaceStore(), { client, t: createI18n().t }));
  await downloads.start(download);
  return downloads;
}

describe("a downloaded package that waits for the plugins page", () => {
  it("is handed over once", async () => {
    const downloads = await downloadedAt(1_000);
    vi.setSystemTime(1_999);
    expect(downloads.takeStaged()).toEqual(staged);
    expect(downloads.takeStaged()).toBeNull();
    expect(downloads.state().failure).toBeNull();
  });

  it("is dropped after its time, and its entry says to download it again", async () => {
    const downloads = await downloadedAt(1_000);
    vi.setSystemTime(2_000);
    expect(downloads.takeStaged()).toBeNull();
    expect(downloads.state()).toMatchObject({ staged: null, failure: { key: "main clock" } });
    expect(downloads.state().failure?.text).toBe(
      "Version 1.1.0 was downloaded and waited too long for your answer. Download it again.",
    );
  });

  it("is handed over on a device whose clock is ahead of the core's", async () => {
    const downloads = await downloadedAt(9_000);
    expect(downloads.takeStaged()).toEqual(staged);
  });
});
