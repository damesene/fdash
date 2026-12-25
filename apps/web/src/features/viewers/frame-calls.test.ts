import type { CoreClient } from "@fdash-app/web-core";
import { describe, expect, it, vi } from "vitest";
import { frameCalls } from "./frame-calls.ts";

const PATH = { rootId: "media", segments: ["photo.jpg"] };

function calls(fileHints: CoreClient["fileHints"]) {
  const client = {
    fileHints,
    renditionUrl: (token: string) => `http://fdash/api/v1/fs/rendition?token=${token}`,
  } as unknown as CoreClient;
  return frameCalls({
    client,
    pluginId: "image-viewer",
    file: () => PATH,
    shell: { runOnFile: () => null, openFolder: () => null },
    showMessage: () => undefined,
    showing: () => undefined,
    saveState: () => undefined,
  });
}

describe("frameCalls in a window of its own", () => {
  it("refuses what needs the shell, with a message for the user", async () => {
    const refused = frameCalls({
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
    expect(await refused.showMessage("info", "Still here")).toEqual({ ok: true, value: null });
  });
});

describe("frameCalls the shell could not do", () => {
  it("are refused with the shell's reason", async () => {
    const error = { code: "CONFLICT", message: "Full" } as const;
    const full = frameCalls({
      client: {} as CoreClient,
      pluginId: "organizer",
      file: () => undefined,
      shell: { runOnFile: () => error, openFolder: () => error },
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
