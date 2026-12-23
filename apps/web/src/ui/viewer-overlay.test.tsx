// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { useViewers } from "../features/viewers/use-viewers.ts";
import { renderWithApp } from "../test-support/render.tsx";
import { ViewerOverlay } from "./viewer-overlay.tsx";

afterEach(cleanup);

const PATH = { rootId: "media", segments: ["notes.txt"] };
const TEXT = {
  id: "text-viewer.text",
  title: "Text",
  pluginId: "text-viewer",
  pluginVersion: "1.0.0",
  page: "dist/ui/index.html",
  readsFiles: true,
  renditions: false,
  settings: false,
};
const HEX = { ...TEXT, id: "hex.view", title: "Hex", pluginId: "hex" };

function viewers(overrides: Partial<ReturnType<typeof useViewers>>): ReturnType<typeof useViewers> {
  return {
    controls: {} as never,
    open: null,
    question: null,
    choose: vi.fn(),
    showing: vi.fn(),
    download: vi.fn(),
    dismissQuestion: vi.fn(),
    themeKey: "system",
    ...overrides,
  };
}

const posted: unknown[] = [];
let receive: (data: unknown) => void = () => undefined;

function overlay(state: ReturnType<typeof useViewers>, run = vi.fn(), switchable = true) {
  posted.length = 0;
  const connectFrame = vi.fn((_frame: HTMLIFrameElement, onMessage: (data: unknown) => void) => {
    receive = onMessage;
    return {
      token: "fake-frame-token-0123456789",
      post: (message: unknown) => void posted.push(message),
      theme: () => ({}),
      frameSize: () => ({ width: 1000, height: 500, devicePixelRatio: 1 }),
      close: () => undefined,
    };
  });
  renderWithApp(
    <ViewerOverlay
      viewers={state}
      platform={{ connectFrame, themeTokens: () => ({ "--fd-fg": "#111", "--fd-list-bg": "#fff" }) }}
      run={run}
      isEnabled={() => switchable}
      runOnFile={() => undefined}
      openFolder={() => undefined}
      onNotice={() => undefined}
    />,
    {
      pluginAssetUrl: (id, version, file) => `/assets/${id}/${version}/${file}`,
      pluginFileUrl: async () => ({ ok: true, value: { url: "/cap?token=a", expiresInSeconds: 60 } }),
    },
  );
  return { run, connectFrame };
}

describe("ViewerOverlay", () => {
  it("shows the viewer's page from the plugin's assets and closes and switches by command", () => {
    const { run, connectFrame } = overlay(
      viewers({
        open: {
          path: PATH,
          name: "notes.txt",
          viewer: TEXT,
          count: 2,
          showing: { path: PATH, name: "notes.txt" },
        },
      }),
    );
    const dialog = screen.getByRole("dialog", { name: "notes.txt" });
    const frame = within(dialog).getByTestId("viewer-page");
    expect(frame.getAttribute("title")).toBe("Text");
    // The theme rides in the fragment, so the page is styled from its first paint (m6-plan item 17).
    expect(frame.getAttribute("src")).toBe(
      "/assets/text-viewer/1.0.0/dist/ui/index.html#--fd-fg=%23111&--fd-list-bg=%23fff",
    );
    expect(connectFrame).toHaveBeenCalledWith(frame, expect.any(Function));
    fireEvent.click(within(dialog).getByRole("button", { name: "Open with another viewer" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close viewer" }));
    expect(run.mock.calls).toEqual([["viewer.switch"], ["viewer.close"]]);
  });

  it("tells the page when focus enters it and moves focus to Close when the page hands it back (item 14)", () => {
    overlay(
      viewers({
        open: {
          path: PATH,
          name: "notes.txt",
          viewer: TEXT,
          count: 1,
          showing: { path: PATH, name: "notes.txt" },
        },
      }),
    );
    const dialog = screen.getByRole("dialog", { name: "notes.txt" });
    act(() => receive({ type: "ready", protocolVersion: 2 }));
    fireEvent.focus(within(dialog).getByTestId("viewer-page"));
    expect(posted.map((message) => (message as { type: string }).type)).toEqual(["init", "focus.enter"]);
    act(() => receive({ type: "focus.leave", token: "fake-frame-token-0123456789" }));
    expect(dialog.ownerDocument.activeElement).toBe(
      within(dialog).getByRole("button", { name: "Close viewer" }),
    );
  });

  it("asks which viewer opens the file and passes on Always use", () => {
    const state = viewers({
      question: {
        path: PATH,
        name: "notes.txt",
        matches: { viewers: [TEXT, HEX], extension: ".txt", chosen: false },
      },
    });
    overlay(state);
    const dialog = screen.getByRole("dialog", { name: "Open notes.txt with" });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Always use for .txt" }));
    expect(
      within(dialog)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Text", "Hex", "Download"]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Hex" }));
    expect(state.choose).toHaveBeenCalledWith(HEX, true);
  });

  it("offers Download alone for a file no viewer opens, without Always use", () => {
    const state = viewers({
      question: { path: PATH, name: "film.mkv", matches: { viewers: [], extension: ".mkv", chosen: false } },
    });
    overlay(state);
    const dialog = screen.getByRole("dialog", { name: "Open film.mkv with" });
    expect(dialog.textContent).toContain("No viewer opens this file.");
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Download" }));
    expect(state.download).toHaveBeenCalled();
    expect(state.choose).not.toHaveBeenCalled();
  });

  it("says a file without an extension cannot be remembered", () => {
    overlay(
      viewers({
        question: { path: PATH, name: "README", matches: { viewers: [TEXT], extension: "", chosen: false } },
      }),
    );
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByRole("dialog").textContent).toContain("cannot be remembered");
  });

  it("is named after the file the page shows now", () => {
    overlay(
      viewers({
        open: {
          path: PATH,
          name: "notes.txt",
          viewer: TEXT,
          count: 1,
          showing: { path: { rootId: "media", segments: ["later.txt"] }, name: "later.txt" },
        },
      }),
    );
    expect(screen.getByRole("dialog", { name: "later.txt" })).toBeTruthy();
  });
});
