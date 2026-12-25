// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FrameDesk } from "../features/frames/frame-desk.ts";
import { FrameDeskProvider } from "../features/frames/frame-desk-context.ts";
import { FULL_WINDOW_VIEWER } from "../features/viewers/use-viewer-pages.ts";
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

const OPEN = {
  path: PATH,
  name: "notes.txt",
  viewer: TEXT,
  count: 2,
  showing: { path: PATH, name: "notes.txt" },
};

function overlay(state: ReturnType<typeof useViewers>, run = vi.fn(), switchable = true) {
  const desk = new FrameDesk({ hidden: 0 });
  renderWithApp(
    <FrameDeskProvider value={desk}>
      <ViewerOverlay viewers={state} run={run} isEnabled={() => switchable} />
    </FrameDeskProvider>,
  );
  return { run, desk };
}

describe("ViewerOverlay", () => {
  it("names the viewer after its file and closes and switches by command", () => {
    const { run } = overlay(viewers({ open: OPEN }));
    const region = screen.getByRole("region", { name: "notes.txt" });
    fireEvent.click(within(region).getByRole("button", { name: "Open with another viewer" }));
    fireEvent.click(within(region).getByRole("button", { name: "Close viewer" }));
    expect(run.mock.calls).toEqual([["viewer.switch"], ["viewer.close"]]);
  });

  it("moves the focus to Close when the page hands it back (item 14)", () => {
    const { desk } = overlay(viewers({ open: OPEN }));
    act(() => desk.leaveFocus(FULL_WINDOW_VIEWER));
    const close = screen.getByRole("button", { name: "Close viewer" });
    expect(close.ownerDocument.activeElement).toBe(close);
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
    const later = { path: { rootId: "media", segments: ["later.txt"] }, name: "later.txt" };
    overlay(viewers({ open: { ...OPEN, showing: later } }));
    expect(screen.getByRole("region", { name: "later.txt" })).toBeTruthy();
  });
});
