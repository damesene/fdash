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
    runOnFile: () => undefined,
    openFolder: () => undefined,
    showMessage: () => undefined,
    showing: () => undefined,
    saveState: () => undefined,
  });
}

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
