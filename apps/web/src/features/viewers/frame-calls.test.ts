import type { JobDto } from "@fdash-app/contracts";
import type { CoreClient, CoreClientError } from "@fdash-app/web-core";
import { describe, expect, it, vi } from "vitest";
import { type FrameShellCalls, frameCalls } from "./frame-calls.ts";

const PATH = { rootId: "media", segments: ["photo.jpg"] };

const NO_SETTINGS = { settings: vi.fn(), saveSettings: vi.fn() };

function calls(fileHints: CoreClient["fileHints"]) {
  const client = {
    fileHints,
    renditionUrl: (token: string) => `http://fdash/api/v1/fs/rendition?token=${token}`,
  } as unknown as CoreClient;
  return frameCalls({
    settings: NO_SETTINGS,
    client,
    pluginId: "image-viewer",
    file: () => PATH,
    shell: { runOnFile: () => null, openFolder: () => null, startTask: vi.fn() },
    showMessage: () => undefined,
    showing: () => undefined,
    saveState: () => undefined,
  });
}

describe("frameCalls in a window of its own", () => {
  it("refuses what needs the shell, with a message for the user", async () => {
    const refused = frameCalls({
      settings: NO_SETTINGS,
      client: {} as CoreClient,
      pluginId: "text-viewer",
      file: () => PATH,
      shell: { refusal: "Attach the tab back" },
      showMessage: () => undefined,
      showing: () => undefined,
      saveState: () => undefined,
    });
    const refusal = { ok: false, error: { code: "UNSUPPORTED", message: "Attach the tab back" } };
    expect(await refused.invokeCommand("text-viewer.count")).toEqual(refusal);
    expect(await refused.openPath(PATH)).toEqual(refusal);
    expect(await refused.startTask({ taskId: "scan", input: null })).toEqual(refusal);
    expect(await refused.cancelTask("j1")).toEqual(refusal);
    expect(await refused.showMessage("info", "Still here")).toEqual({ ok: true, value: null });
  });
});

describe("frameCalls the shell could not do", () => {
  it("are refused with the shell's reason", async () => {
    const error = { code: "CONFLICT", message: "Full" } as const;
    const full = frameCalls({
      settings: NO_SETTINGS,
      client: {} as CoreClient,
      pluginId: "organizer",
      file: () => undefined,
      shell: { runOnFile: () => error, openFolder: () => error, startTask: vi.fn() },
      showMessage: () => undefined,
      showing: () => undefined,
      saveState: () => undefined,
    });
    expect(await full.openPath(PATH)).toEqual({ ok: false, error });
    expect(await full.invokeCommand("organizer.open")).toEqual({ ok: false, error });
  });
});

describe("frameCalls rendition (ADR-0034, viewer use)", () => {
  it("asks the core's hints for one file at the page's size and answers its rendition URL", async () => {
    const fileHints = vi.fn<CoreClient["fileHints"]>(async () => ({
      ok: true,
      value: {
        items: [
          {
            rendition: {
              state: "available",
              token: "t",
              edge: 2048,
              pixelSize: { width: 4000, height: 3000 },
            },
          },
        ],
      },
    }));
    const answer = await calls(fileHints).rendition(PATH, 1900);
    expect(fileHints).toHaveBeenCalledWith({
      body: { items: [{ path: PATH, rendition: true }], edge: 1900 },
    });
    expect(answer).toEqual({
      ok: true,
      value: {
        url: "http://fdash/api/v1/fs/rendition?token=t",
        edge: 2048,
        pixelSize: { width: 4000, height: 3000 },
      },
    });
  });

  it("passes a refusal on as the frame protocol's error", async () => {
    const answer = await calls(async () => ({
      ok: false,
      error: { kind: "api", code: "PERMISSION_DENIED", message: "No" },
    })).rendition(PATH, 100);
    expect(answer).toEqual({ ok: false, error: { code: "PERMISSION_DENIED", message: "No" } });
  });
});

describe("frameCalls tasks (ADR-0045)", () => {
  const withTasks = (
    startTask: FrameShellCalls["startTask"],
    cancelJob: CoreClient["cancelJob"] = vi.fn<CoreClient["cancelJob"]>(),
  ) =>
    frameCalls({
      settings: NO_SETTINGS,
      client: { cancelJob } as unknown as CoreClient,
      pluginId: "board",
      file: () => undefined,
      shell: { runOnFile: () => null, openFolder: () => null, startTask },
      showMessage: () => undefined,
      showing: () => undefined,
      saveState: () => undefined,
    });
  const gone: CoreClientError = { kind: "api", code: "NOT_FOUND", message: "No such job" };

  it("answers the id of the job the shell started, nothing else of it", async () => {
    const startTask = vi.fn(async () => ({
      ok: true as const,
      value: { id: "j1", label: "Scan" } as unknown as JobDto,
    }));
    const task = { taskId: "scan", input: { deep: true }, title: "Looking" };
    expect(await withTasks(startTask).startTask(task)).toEqual({ ok: true, value: { jobId: "j1" } });
    expect(startTask).toHaveBeenCalledWith(task);
  });

  it("cancels the job, and passes refusals of both on", async () => {
    const cancelJob = vi.fn(async () => ({ ok: true as const, value: {} as JobDto }));
    const refused = async () => ({ ok: false as const, error: gone });
    expect(await withTasks(refused, cancelJob).cancelTask("j1")).toEqual({ ok: true, value: null });
    expect(cancelJob).toHaveBeenCalledWith({ params: { id: "j1" } });
    const error = { code: "NOT_FOUND", message: "No such job" };
    expect(await withTasks(refused, refused).cancelTask("j1")).toEqual({ ok: false, error });
    expect(await withTasks(refused).startTask({ taskId: "scan", input: null })).toEqual({ ok: false, error });
  });
});

describe("frameCalls findJob", () => {
  it("tells a job the core does not have from a core that was not reached", async () => {
    const answers = [
      { ok: false, error: { kind: "api", code: "NOT_FOUND", message: "No such job" } },
      { ok: false, error: { kind: "api", code: "INTERNAL_ERROR", message: "Broken" } },
      { ok: false, error: { kind: "network", message: "Offline" } },
      {
        ok: true,
        value: { id: "j1", status: "succeeded", progress: {}, task: { pluginId: "board", taskName: "scan" } },
      },
    ];
    const getJob = vi.fn(async () => answers.shift());
    const { findJob } = frameCalls({
      settings: NO_SETTINGS,
      client: { getJob } as unknown as CoreClient,
      pluginId: "board",
      file: () => undefined,
      shell: { refusal: "Attach the tab back" },
      showMessage: () => undefined,
      showing: () => undefined,
      saveState: () => undefined,
    });
    expect([await findJob("j1"), await findJob("j1"), await findJob("j1")]).toEqual([
      "gone",
      "unknown",
      "unknown",
    ]);
    expect(await findJob("j1")).toMatchObject({ jobId: "j1", kind: "task", status: "succeeded" });
    expect(getJob).toHaveBeenCalledWith({ params: { id: "j1" } });
  });
});

describe("frameCalls data (ADR-0046)", () => {
  it("reach the store of the page's own plugin, also from a window of its own", async () => {
    const getPluginData = vi.fn(async () => ({ ok: true as const, value: { value: 1 } }));
    const setPluginData = vi.fn(async () => ({ ok: true as const, value: undefined }));
    const { data } = frameCalls({
      settings: NO_SETTINGS,
      client: { getPluginData, setPluginData } as unknown as CoreClient,
      pluginId: "board",
      file: () => undefined,
      shell: { refusal: "Attach the tab back" },
      showMessage: () => undefined,
      showing: () => undefined,
      saveState: () => undefined,
    });
    expect(await data.get("a")).toEqual({ ok: true, value: { value: 1 } });
    expect(getPluginData).toHaveBeenCalledWith({ params: { id: "board" }, query: { key: "a" } });
    expect(await data.set("a", [1])).toEqual({ ok: true, value: null });
    expect(setPluginData).toHaveBeenCalledWith({ params: { id: "board" }, body: { key: "a", value: [1] } });
  });
});
