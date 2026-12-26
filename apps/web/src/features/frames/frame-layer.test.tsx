// @vitest-environment happy-dom
import type { HostToFrame } from "@fdash-app/contracts";
import { createWorkspace } from "@fdash-app/web-core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isAttended } from "./attended.ts";
import { FrameDesk } from "./frame-desk.ts";
import { FrameDeskProvider, useFrameStatus } from "./frame-desk-context.ts";
import { FrameLayer, type FramePage } from "./frame-layer.tsx";
import { FrameSlot } from "./frame-slot.tsx";
import { PAGE_START_LIMIT_MS } from "./use-frame-host.ts";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const TOKEN = "fake-frame-token-0123456789";
const READY = { type: "ready", protocolVersion: 2 };

function pageOf(tabId: string, shown = true, page = "text"): FramePage {
  return {
    key: { tabId, page },
    shown,
    url: `/assets/${page}/index.html`,
    label: tabId,
    onFocus: () => undefined,
    onFiles: () => undefined,
    host: {
      start: { pluginId: "acme", slot: "viewer" },
      context: { locale: "en", appKeys: [], device: "computer", shown: true },
      readsFiles: false,
      calls: {} as FramePage["host"]["calls"],
      onKey: () => undefined,
    },
  };
}

function setup(hidden = 2) {
  const desk = new FrameDesk();
  const limits = { hidden };
  const posted: string[] = [];
  const receive: ((data: unknown) => void)[] = [];
  const platform = {
    themeTokens: () => ({ "--fd-fg": "#111", "--fd-list-bg": "#fff" }),
    connectFrame: (_frame: object, onData: (data: unknown) => void) => {
      receive.push(onData);
      return {
        token: TOKEN,
        post: (message: unknown) => void posted.push((message as HostToFrame).type),
        theme: () => ({}),
        frameSize: () => ({ width: 1000, height: 500, devicePixelRatio: 1 }),
        close: () => undefined,
      };
    },
  };
  /** The window: views with a slot each, in the order of `slots`, beside the layer. */
  const view = (pages: readonly FramePage[], slots: readonly string[], onLeave = () => undefined) => (
    <FrameDeskProvider value={desk}>
      {slots.map((tabId) => (
        <section key={tabId} aria-label={`View of ${tabId}`}>
          <Status tabId={tabId} />
          <FrameSlot
            tabId={tabId}
            label={tabId}
            enterable
            onFocusLeave={onLeave}
            placeRef={{ current: null }}
          />
        </section>
      ))}
      <FrameLayer desk={desk} pages={pages} limits={limits} platform={platform} themeKey="light" />
    </FrameDeskProvider>
  );
  return { desk, posted, receive, view };
}

function Status({ tabId }: { readonly tabId: string }) {
  const { failed, retry } = useFrameStatus(tabId);
  return failed ? (
    <button type="button" onClick={retry}>
      Retry {tabId}
    </button>
  ) : null;
}

const frames = () => screen.getAllByTestId("viewer-page");

describe("the frame layer", () => {
  it("draws the page of a shown tab with the theme in its URL and leaves the focus alone", () => {
    const { desk, receive, view } = setup();
    render(view([pageOf("a")], ["a"]));
    const [frame] = frames();
    act(() => receive[0]?.(READY));
    expect(frame?.getAttribute("title")).toBe("a");
    // The theme rides in the fragment, so the page is styled from its first paint (m6-plan item 17).
    expect(frame?.getAttribute("src")).toBe("/assets/text/index.html#--fd-fg=%23111&--fd-list-bg=%23fff");
    const active = () => frame?.ownerDocument.activeElement;
    expect(active()).not.toBe(frame);
    act(() => desk.focusPage("a", null));
    expect(active()).toBe(frame);
  });

  it("knows whether the user is in a page: it has the focus, and no dialog, menu or drawer is open", () => {
    const { desk, receive, view } = setup();
    const { container } = render(view([pageOf("a"), pageOf("b")], ["a", "b"]));
    act(() => receive[0]?.(READY));
    act(() => desk.focusPage("a", null));
    expect(["a", "b", "gone"].map((tabId) => desk.hasUser(tabId))).toEqual([true, false, false]);
    // The user is in another window: the page keeps the focus of this one.
    const inWindow = vi.spyOn(container.ownerDocument, "hasFocus").mockReturnValue(false);
    expect(desk.hasUser("a")).toBe(false);
    inWindow.mockReturnValue(true);
    expect(desk.hasUser("a")).toBe(true);
    const drawer = {};
    act(() => desk.cover(drawer, "all"));
    expect(desk.hasUser("a")).toBe(false);
    act(() => desk.cover(drawer, null));
    // What a modal view does to all that is outside it.
    container.setAttribute("aria-hidden", "true");
    expect(desk.hasUser("a")).toBe(false);
  });

  it("takes a focus that nothing has for the user's place in the page of the active panel", () => {
    const { desk, view } = setup();
    const { container, rerender } = render(
      <>
        <input aria-label="Filter" />
        {view([pageOf("a"), pageOf("b"), pageOf("c", false)], ["a", "b"])}
      </>,
    );
    const page = container.ownerDocument;
    let workspace = createWorkspace({ panels: ["left", "right"], tabs: ["a", "b"] });
    const attended = () => ["a", "b", "c"].filter((tabId) => isAttended(workspace, desk, tabId));
    // As a browser may leave it after a tap in a page.
    expect(page.activeElement).toBe(page.body);
    expect(attended()).toEqual(["a"]);
    workspace = { ...workspace, activePanel: 1 };
    expect(attended()).toEqual(["b"]);
    const inWindow = vi.spyOn(page, "hasFocus").mockReturnValue(true);
    const nowhere = vi.spyOn(page, "activeElement", "get").mockReturnValue(null);
    expect(attended()).toEqual(["b"]);
    nowhere.mockRestore();
    screen.getByRole("textbox", { name: "Filter" }).focus();
    expect(attended()).toEqual([]);
    screen.getByRole("textbox", { name: "Filter" }).blur();
    expect(attended()).toEqual(["b"]);
    inWindow.mockReturnValue(false);
    expect(attended()).toEqual([]);
    inWindow.mockRestore();
    container.setAttribute("aria-hidden", "true");
    expect(attended()).toEqual([]);
    container.removeAttribute("aria-hidden");
    // The active tab's page is out of sight.
    rerender(
      <>
        <input aria-label="Filter" />
        {view([pageOf("a"), pageOf("b", false), pageOf("c", false)], ["a", "b"])}
      </>,
    );
    expect(attended()).toEqual([]);
  });

  it("hands files dropped on a page to that page alone, and knows the page they are over", () => {
    const { desk, posted, receive, view } = setup();
    const onFiles = vi.fn();
    render(view([{ ...pageOf("a"), onFiles }, pageOf("b")], ["a", "b"]));
    act(() => receive[0]?.(READY));
    act(() => receive[1]?.(READY));
    const files = [
      { path: { rootId: "work", segments: ["a.txt"] }, displayName: "a.txt", kind: "file" as const },
    ];
    act(() => desk.setDropOver("a", true));
    act(() => desk.setDropOver("b", false));
    expect(desk.getState().dropOver).toBe("a");
    act(() => desk.setDropOver("a", false));
    expect(desk.getState().dropOver).toBeNull();
    act(() => desk.giveFiles("a", files));
    expect(posted.filter((type) => type === "files.dropped")).toHaveLength(1);
    expect(onFiles).toHaveBeenCalledExactlyOnceWith(files);
  });

  it("keeps the same element in the same place in the document whatever moves around it", () => {
    const { view } = setup();
    const { rerender } = render(view([pageOf("a"), pageOf("b")], ["a", "b"]));
    const before = frames();
    // The tabs change their order, their views change places, one goes behind, the layout is replaced.
    rerender(view([pageOf("b"), pageOf("a")], ["b", "a"]));
    expect(frames()).toEqual(before);
    rerender(view([pageOf("b"), pageOf("a", false)], ["b"]));
    rerender(view([pageOf("a"), pageOf("b")], []));
    rerender(view([pageOf("a"), pageOf("b")], ["a", "b"]));
    expect(frames().map((frame, index) => frame === before[index])).toEqual([true, true]);
  });

  it("puts a frame where its slot is and leaves it there while its tab is hidden", () => {
    const { view } = setup();
    const place = { x: 5, y: 6, width: 70, height: 80 } as DOMRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(place);
    const { rerender } = render(view([pageOf("a")], ["a"]));
    const style = frames()[0]?.getAttribute("style");
    expect(style).toContain("--frame-x: 5px");
    rerender(view([pageOf("a", false), pageOf("b")], ["b"]));
    const [hidden, shown] = frames();
    expect(hidden?.getAttribute("style")).toBe(style);
    expect([hidden, shown].map((frame) => frame?.hasAttribute("inert"))).toEqual([true, false]);
  });

  it("removes the frame of a closed tab", () => {
    const { view } = setup();
    const { rerender } = render(view([pageOf("a")], ["a"]));
    rerender(view([], []));
    expect(screen.queryAllByTestId("viewer-page")).toEqual([]);
  });

  it("offers Retry for a page that did not start, which loads it in a new frame", () => {
    const { view } = setup();
    render(view([pageOf("a")], ["a"]));
    const [first] = frames();
    expect(screen.queryByRole("button")).toBeNull();
    act(() => void vi.advanceTimersByTime(PAGE_START_LIMIT_MS));
    fireEvent.click(screen.getByRole("button", { name: "Retry a" }));
    expect(frames()).toHaveLength(1);
    expect(frames()[0]).not.toBe(first);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("tells the page when it gets the focus and the view when the page hands it back (item 14)", () => {
    const { posted, receive, view } = setup();
    const onLeave = vi.fn();
    render(view([pageOf("a")], ["a"], onLeave));
    act(() => receive[0]?.(READY));
    const [frame] = frames();
    if (frame !== undefined) fireEvent.focus(frame);
    expect(posted).toEqual(["init", "focus.enter"]);
    act(() => receive[0]?.({ type: "focus.leave", token: TOKEN }));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it("gives a page the focus once it is in sight when it was asked for before", () => {
    const { desk, receive, view } = setup();
    desk.focusPage("b", null);
    const { rerender } = render(view([pageOf("a"), pageOf("b", false)], ["a"]));
    rerender(view([pageOf("a", false), pageOf("b")], ["b"]));
    act(() => receive[1]?.(READY));
    const [, second] = frames();
    expect(second?.ownerDocument.activeElement).toBe(second);
  });

  // A page that is still loading hears no key: Escape pressed at once would be lost.
  it("gives a page the focus only once it started, unless the user went on to something else", () => {
    const { desk, receive, view } = setup();
    const before = (
      <>
        <input aria-label="Before" />
        {view([pageOf("a")], ["a"])}
      </>
    );
    render(before);
    const active = () => frames()[0]?.ownerDocument.activeElement;
    const start = screen.getByLabelText("Before");
    act(() => start.focus());
    act(() => desk.focusPage("a", start));
    expect(active()).toBe(start);
    act(() => receive[0]?.(READY));
    expect(active()).toBe(frames()[0]);
    cleanup();

    const again = setup();
    render(
      <>
        <input aria-label="Elsewhere" />
        {again.view([pageOf("a")], ["a"])}
      </>,
    );
    act(() => again.desk.focusPage("a", null));
    act(() => screen.getByLabelText("Elsewhere").focus());
    act(() => again.receive[0]?.(READY));
    expect(active()).toBe(screen.getByLabelText("Elsewhere"));
  });

  it("leaves the focus in the page the user went into while another one was loading", () => {
    const { desk, receive, view } = setup();
    render(view([pageOf("slow"), pageOf("b")], ["slow", "b"]));
    act(() => receive[1]?.(READY));
    act(() => desk.focusPage("slow", null));
    const [, b] = frames();
    act(() => b?.focus());
    act(() => receive[0]?.(READY));
    expect(b?.ownerDocument.activeElement).toBe(b);
  });

  it("follows the name of the page without loading it again", () => {
    const { view } = setup();
    const { rerender } = render(view([pageOf("a")], ["a"]));
    const [frame] = frames();
    rerender(view([{ ...pageOf("a"), label: "b.txt, Text viewer" }], ["a"]));
    expect(frames()[0]).toBe(frame);
    expect(frame?.getAttribute("title")).toBe("b.txt, Text viewer");
  });

  it("keeps pages out of the way of what lies or moves over them, the strongest need first", () => {
    const { desk, view } = setup();
    render(view([pageOf("a")], ["a"]));
    const [drag, drawer, pager] = [{}, {}, {}];
    const state = () => {
      const classes = frames()[0]?.getAttribute("class") ?? "";
      return {
        pointer: !classes.includes("pointer-events-none"),
        inert: frames()[0]?.hasAttribute("inert"),
        seen: !classes.includes("invisible"),
      };
    };
    act(() => desk.cover(drag, "pointer"));
    expect(state()).toEqual({ pointer: false, inert: false, seen: true });
    act(() => desk.cover(drawer, "all"));
    expect(state()).toEqual({ pointer: false, inert: true, seen: true });
    act(() => desk.cover(pager, "hidden"));
    expect(state()).toMatchObject({ inert: true, seen: false });
    act(() => {
      for (const owner of [drag, drawer, pager]) desk.cover(owner, null);
    });
    expect(state()).toEqual({ pointer: true, inert: false, seen: true });
  });
});
