import type { JobDto, PluginDto } from "@fdash-app/contracts";
import { describe, expect, it, vi } from "vitest";
import { WorkspaceStore } from "../../features/workspace/workspace-store.ts";
import { testModuleHost } from "../../test-support/module-host.ts";
import { FolderDownloadRuntime } from "./folder-download-runtime.ts";

const ZIP = { operationId: "pack", label: "Zip archive", extension: ".zip", mime: "application/zip" };
const TAR = { operationId: "tar", label: "Tar archive", extension: ".tar", mime: "application/x-tar" };

const plugin = (id: string, source: PluginDto["source"], downloads: PluginDto["downloads"]): PluginDto => ({
  id,
  name: id,
  version: "1.0.0",
  source,
  status: "enabled",
  permissions: { fs: "read", network: [] },
  commands: [],
  ...(downloads === undefined ? {} : { downloads }),
});

const job: JobDto = {
  id: "d1",
  kind: "download",
  status: "queued",
  label: { kind: "download", items: { names: ["photos"], count: 1 }, fileName: "photos.zip" },
  progress: { phase: "scanning", bytesDone: 0, itemsDone: 0 },
  createdAt: 1,
  attempt: 1,
};

const photos = { rootId: "media", segments: ["photos"] };

function setup(fail = false) {
  let stored = {
    revision: 0,
    value: { defaultFormat: null as { pluginId: string; operationId: string } | null },
  };
  const client = {
    createDownloadJob: vi.fn(async () =>
      fail
        ? { ok: false as const, error: { kind: "network" as const, message: "Offline" } }
        : { ok: true as const, value: job },
    ),
    downloadJobUrl: (id: string) => `/api/v1/jobs/${id}/download`,
    getUserData: vi.fn(async () => ({
      ok: true as const,
      value: { shape: "document" as const, key: "folder-download", ...stored },
    })),
    saveUserDocument: vi.fn(
      async ({ body: { value }, revision }: { body: { value: unknown }; revision: number }) => {
        stored = { revision: revision + 1, value: value as typeof stored.value };
        return {
          ok: true as const,
          value: { shape: "document" as const, key: "folder-download", ...stored },
        };
      },
    ),
  };
  const fetched: string[] = [];
  const notices: string[] = [];
  const reloads: string[] = [];
  const runtime = new FolderDownloadRuntime(
    testModuleHost(new WorkspaceStore(), {
      client,
      plugins: () => [plugin("archive-zip", "builtin", [ZIP]), plugin("acme-tar", "installed", [TAR])],
      download: (url) => void fetched.push(url),
      notify: (message) => void notices.push(message),
      reloadJobs: () => void reloads.push("jobs"),
    }),
  );
  return { runtime, client, fetched, notices, reloads };
}

describe("folder download in the shell", () => {
  it("creates the download job, has the browser fetch its file and reads the jobs again", async () => {
    const { runtime, client, fetched, reloads } = setup();
    const [format] = runtime.formats();
    expect(format?.pluginId).toBe("acme-tar");
    if (format !== undefined) runtime.download([photos], format);
    await vi.waitFor(() => expect(fetched).toEqual(["/api/v1/jobs/d1/download"]));
    expect(client.createDownloadJob).toHaveBeenCalledWith({
      body: { sources: [photos], pluginId: "acme-tar", operationId: "tar" },
    });
    expect(reloads).toEqual(["jobs"]);
  });

  it("shows a failure in the status line and fetches nothing", async () => {
    const { runtime, fetched, notices } = setup(true);
    const [format] = runtime.formats();
    if (format !== undefined) runtime.download([photos], format);
    await vi.waitFor(() => expect(notices).toEqual(["folderDownload.failed"]));
    expect(fetched).toEqual([]);
  });

  it("downloads in the format chosen in Download as… and keeps it as the default with Always use", async () => {
    const { runtime, client, fetched } = setup();
    // The shell listens while it runs; the stored choice loads then.
    const stop = runtime.subscribe(() => undefined);
    runtime.ask([photos]);
    expect(runtime.overlay()).not.toBeNull();
    const zip = runtime.formats().find((format) => format.pluginId === "archive-zip");
    if (zip !== undefined) runtime.choose(zip, true);
    expect(runtime.overlay()).toBeNull();
    await vi.waitFor(() => expect(fetched).toHaveLength(1));
    expect(client.createDownloadJob.mock.calls.at(-1)).toMatchObject([{ body: { pluginId: "archive-zip" } }]);
    await vi.waitFor(() =>
      expect(client.saveUserDocument).toHaveBeenCalledWith({
        params: { key: "folder-download" },
        body: { value: { defaultFormat: { pluginId: "archive-zip", operationId: "pack" } } },
        revision: 0,
      }),
    );
    await vi.waitFor(() => expect(runtime.formats()[0]?.pluginId).toBe("archive-zip"));
    stop();
  });
});
