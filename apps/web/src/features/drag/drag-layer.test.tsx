// @vitest-environment happy-dom
import type { EntryDto, VfsPathDto } from "@fdash-app/contracts";
import {
  createWorkspace,
  entryRows,
  LONG_PRESS_MS,
  type PanelIndex,
  SPRING_LOAD_MS,
  type TouchDropPreference,
  type WorkspaceState,
  withParentRow,
  workspaceReducer,
} from "@fdash-app/web-core";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithApp } from "../../test-support/render.tsx";
import type { PanelView } from "../panel/use-panel-view.ts";
import type { DragEnvironment, DragKeyListener } from "./drag-environment.ts";
import { DragLayer, type DragLayerProps, type PressedRow } from "./drag-layer.tsx";
import type { DropQuestion } from "./drop-menu.tsx";
import { useListDraggable } from "./drop-targets.tsx";
import { type PageZone, useDropState } from "./drop-zones.ts";

afterEach(cleanup);

const src: VfsPathDto = { rootId: "work", segments: ["src"] };
const dst: VfsPathDto = { rootId: "work", segments: ["dst"] };
const zip: VfsPathDto = { rootId: "ro", segments: [] };

const entry = (parent: VfsPathDto, name: string, kind: EntryDto["kind"] = "file"): EntryDto => ({
  path: { ...parent, segments: [...parent.segments, name] },
  displayName: name,
  kind,
  mtimeMs: 0,
  isHidden: false,
});

const view = (location: VfsPathDto, entries: readonly EntryDto[]): PanelView => ({
  status: "ready",
  error: undefined,
  rows: withParentRow(entryRows(entries), location),
  total: entries.length,
  fetching: false,
  narrowed: null,
});

function workspaceAt(left: VfsPathDto, right: VfsPathDto): WorkspaceState {
  let state = createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] });
  state = workspaceReducer(state, { type: "navigate", location: left });
  state = workspaceReducer(state, { type: "focusPanel", panel: 1 });
  state = workspaceReducer(state, { type: "navigate", location: right });
  state = workspaceReducer(state, { type: "focusPanel", panel: 0 });
  // `a.txt` is marked on the left.
  return workspaceReducer(state, { type: "select", names: ["a.txt"], mode: "add" });
}

/** Two panels whose lists draw their rows as options, and a tab strip; the left list is where drags start. */
function Panels({
  views,
  onHand,
}: {
  readonly views: readonly [PanelView, PanelView];
  readonly onHand: PageZone["give"];
}) {
  const { zones } = useDropState();
  const tab = (tabId: string) => (
    <span
      role="tab"
      tabIndex={-1}
      aria-label={`Tab ${tabId}`}
      aria-selected={false}
      ref={(element) => zones.tab(tabId, element)}
    />
  );
  const drag = useListDraggable("list-0");
  const list = (panel: PanelIndex) => (
    <section aria-label={`Panel ${panel}`} ref={(element) => zones.panel(panel, element)}>
      <div
        role="listbox"
        aria-label={`List ${panel}`}
        ref={(element) => {
          if (panel === 0) drag.setNodeRef(element);
          zones.list(panel, element);
        }}
        {...(panel === 0 ? drag.listeners : {})}
      >
        {views[panel].rows.map((row, index) => (
          <div
            key={row.displayName}
            role="option"
            tabIndex={-1}
            aria-selected={false}
            aria-posinset={index + 1}
            aria-label={row.displayName}
          />
        ))}
      </div>
    </section>
  );
  return (
    <>
      <div role="tablist">
        {tab("l1")}
        {tab("r1")}
      </div>
      {list(0)}
      {list(1)}
      <section
        aria-label="Board"
        ref={(element) => zones.page("p1", element === null ? null : { element, give: onHand })}
      />
    </>
  );
}

type LayerProps = Omit<DragLayerProps, "children" | "question" | "onQuestion">;

/** The drag layer with the drop menu's question kept around it, as the shell does. */
function Layer(props: LayerProps & { readonly children: ReactNode }) {
  const [question, setQuestion] = useState<DropQuestion | null>(null);
  return <DragLayer {...props} question={question} onQuestion={setQuestion} />;
}

/** A fake browser: the element under the pointer is whatever the test points at; keys are sent by the test. */
function fakeEnvironment() {
  let under: Element | null = null;
  let keys: DragKeyListener | null = null;
  const environment: DragEnvironment = {
    elementAt: () => under,
    watchKeys: (listener) => {
      keys = listener;
      return () => {
        keys = null;
      };
    },
    watchFileDrags: () => () => undefined,
  };
  return {
    environment,
    point: (element: Element) => {
      under = element;
    },
    keys: () => {
      if (keys === null) throw new Error("No drag listens to keys");
      return keys;
    },
  };
}

function setup(left: VfsPathDto = src, touchDrop: TouchDropPreference = { setting: "ask", last: "copy" }) {
  const fake = fakeEnvironment();
  const views = [
    view(left, [entry(left, "a.txt"), entry(left, "b.txt"), entry(left, "docs", "directory")]),
    view(dst, [entry(dst, "inbox", "directory"), entry(dst, "c.txt")]),
  ] as const;
  const pressed = { current: null as PressedRow | null };
  const props: LayerProps = {
    pressed,
    workspace: workspaceAt(left, dst),
    views,
    isWritable: (path) => path.rootId === "work",
    environment: fake.environment,
    onTransfer: vi.fn(),
    touchDrop,
    onTouchChoice: vi.fn(),
    now: () => Date.now(),
    onSpringLoad: vi.fn(),
    onUpload: vi.fn(),
    onDragFrom: vi.fn(),
    onTabDrop: vi.fn(),
    onTabDragStart: vi.fn(),
  };
  const onHand = vi.fn();
  renderWithApp(
    <Layer {...props}>
      <Panels views={views} onHand={onHand} />
    </Layer>,
  );
  /** Presses the mouse on row `index` of the left list and moves far enough to start a drag. */
  const startDrag = (index: number) => {
    pressed.current = { panel: 0, index };
    const row = screen.getAllByRole("option")[index];
    if (row === undefined) throw new Error("No such row");
    const at = { clientX: 10, clientY: 10, isPrimary: true, button: 0, pointerType: "mouse" };
    fireEvent.pointerDown(row, at);
    fireEvent.pointerMove(row, { ...at, clientX: 30, clientY: 30 });
  };
  /** Moves the pointer onto `target` (the fake hit test answers it). */
  const moveOver = (target: Element) => {
    fake.point(target);
    fireEvent.pointerMove(target, { clientX: 50, clientY: 50, isPrimary: true, pointerType: "mouse" });
  };
  const drop = (target: Element) =>
    fireEvent.pointerUp(target, { clientX: 50, clientY: 50, isPrimary: true });
  const inbox = () => screen.getByRole("option", { name: "inbox" });
  /** Long-presses row `index` of the left list with a finger until the drag starts (fake timers). */
  const touchStart = (index: number) => {
    pressed.current = { panel: 0, index };
    const row = screen.getAllByRole("option")[index];
    if (row === undefined) throw new Error("No such row");
    fireEvent.touchStart(row, { touches: [{ clientX: 10, clientY: 10 }] });
    act(() => {
      vi.advanceTimersByTime(LONG_PRESS_MS + 10);
    });
    return row;
  };
  /** Moves the finger that started on `row` over `target` (touch events stay with the row). */
  const touchMove = (row: Element, target: Element) => {
    fake.point(target);
    fireEvent.touchMove(row, { touches: [{ clientX: 60, clientY: 80 }] });
  };
  /** Lifts the finger; dnd-kit swallows clicks for a moment after a drag, as a tap comes later. */
  const touchEnd = (row: Element) => {
    fireEvent.touchEnd(row, { touches: [] });
    act(() => {
      vi.advanceTimersByTime(100);
    });
  };
  return { onHand, props, fake, startDrag, moveOver, drop, inbox, touchStart, touchMove, touchEnd };
}

describe("DragLayer", () => {
  it("copies on a mouse drop, and moves while Shift is held, toggled during the drag", () => {
    const { props, fake, startDrag, moveOver, drop, inbox } = setup();
    startDrag(1);
    moveOver(inbox());
    expect(screen.getByRole("img", { name: "Copy 1 item" })).toBeDefined();
    act(() => fake.keys().shift(true));
    expect(screen.getByRole("img", { name: "Move 1 item" })).toBeDefined();
    act(() => fake.keys().shift(false));
    act(() => fake.keys().shift(true));
    drop(inbox());
    expect(props.onTransfer).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ targetDir: { ...dst, segments: ["dst", "inbox"] }, mode: "move" }),
    );
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("names the source tab when its selection is dragged, none for a row dragged alone", () => {
    const { props, startDrag, moveOver, drop, inbox } = setup();
    // Row 1 is `a.txt`, marked: the selection moves and is cleared afterwards.
    startDrag(1);
    moveOver(inbox());
    drop(inbox());
    expect(props.onTransfer).toHaveBeenLastCalledWith(expect.objectContaining({ selectionOf: "l1" }));
    // Row 2 is `b.txt`, not marked: it goes alone and the selection stays.
    startDrag(2);
    moveOver(inbox());
    drop(inbox());
    expect(props.onTransfer).toHaveBeenLastCalledWith(
      expect.objectContaining({
        selectionOf: null,
        items: [expect.objectContaining({ displayName: "b.txt" })],
      }),
    );
  });

  it("does nothing on a drop after Escape cancelled the drag", () => {
    const { props, fake, startDrag, moveOver, drop, inbox } = setup();
    startDrag(1);
    moveOver(inbox());
    act(() => fake.keys().escape());
    expect(screen.queryByRole("img")).toBeNull();
    drop(inbox());
    expect(props.onTransfer).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("calls no onTransfer and asks nothing when the verdict refuses the drop", () => {
    // From a read-only folder, a move (Shift) is refused; so is the items' own folder.
    const { props, fake, startDrag, moveOver, drop, inbox } = setup(zip);
    startDrag(1);
    moveOver(inbox());
    act(() => fake.keys().shift(true));
    expect(screen.getByRole("img", { name: "Cannot drop here" })).toBeDefined();
    drop(inbox());
    startDrag(1);
    const own = screen.getByRole("listbox", { name: "List 0" });
    moveOver(own);
    expect(screen.getByRole("img", { name: "Cannot drop here" })).toBeDefined();
    drop(own);
    expect(props.onTransfer).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("DragLayer clicks after a drag", () => {
  /** Presses and clicks `target`; answers whether the click got past the document. */
  const clicked = (target: Element) => {
    const click = vi.fn();
    target.addEventListener("click", click);
    fireEvent.pointerDown(target, { isPrimary: true, button: 0, pointerType: "mouse" });
    fireEvent.click(target);
    return click.mock.calls.length === 1;
  };

  it("takes a click right after a mouse drop, before any timer has run", () => {
    const { startDrag, moveOver, drop, inbox } = setup();
    startDrag(1);
    moveOver(inbox());
    drop(inbox());
    expect(clicked(inbox())).toBe(true);
  });

  it("takes a tap on the drop menu right after a finger's drop, before any timer has run", () => {
    vi.useFakeTimers();
    const { touchStart, touchMove, inbox } = setup();
    const row = touchStart(1);
    touchMove(row, inbox());
    fireEvent.touchEnd(row, { touches: [] });
    const tapped = clicked(screen.getByRole("menuitem", { name: "Copy here" }));
    vi.useRealTimers();
    expect(tapped).toBe(true);
  });
});

describe("DragLayer with a finger (owner decision 2026-12-21)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const docs = () => screen.getByRole("option", { name: "docs" });

  it("drops onto a folder of the same list and asks at the drop point, the last choice preferred", () => {
    const { props, touchStart, touchMove, touchEnd } = setup(src, { setting: "ask", last: "move" });
    const row = touchStart(1);
    touchMove(row, docs());
    // The menu will ask, so the image claims neither copy nor move.
    expect(screen.getByRole("img", { name: "Drop 1 item, then choose copy or move" })).toBeDefined();
    touchEnd(row);
    expect(props.onTransfer).not.toHaveBeenCalled();
    const menu = screen.getByRole("menu", { name: "Copy or move 1 item" });
    expect(menu).toBeDefined();
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy here" }));
    expect(props.onTouchChoice).toHaveBeenCalledExactlyOnceWith("copy");
    expect(props.onTransfer).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        targetDir: { ...src, segments: ["src", "docs"] },
        mode: "copy",
        selectionOf: "l1",
      }),
    );
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("offers no move out of a folder that cannot be written", () => {
    const { touchStart, touchMove, touchEnd } = setup(zip);
    const row = touchStart(1);
    touchMove(row, screen.getByRole("option", { name: "inbox" }));
    touchEnd(row);
    expect(screen.getByRole("menuitem", { name: "Move here" })).toHaveProperty("disabled", true);
  });

  it("copies at once without the menu when the setting says Always copy", () => {
    const { props, touchStart, touchMove, touchEnd } = setup(src, { setting: "copy", last: "move" });
    const row = touchStart(1);
    touchMove(row, docs());
    expect(screen.getByRole("img", { name: "Copy 1 item" })).toBeDefined();
    touchEnd(row);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(props.onTransfer).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ mode: "copy" }));
  });

  it("hands items to a page that takes them, by finger too, without a question or a job", () => {
    const { onHand, props, touchStart, touchMove, touchEnd } = setup();
    const row = touchStart(1);
    touchMove(row, screen.getByRole("region", { name: "Board" }));
    expect(screen.getByRole("img", { name: "Hand 1 item to the page" })).toBeDefined();
    touchEnd(row);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(onHand).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ displayName: "a.txt" })]);
    expect(props.onTransfer).not.toHaveBeenCalled();
  });

  it("refuses a drop where the items are, with the not-allowed image and no menu", () => {
    const { props, touchStart, touchMove, touchEnd } = setup();
    const row = touchStart(1);
    touchMove(row, screen.getByRole("option", { name: "b.txt" }));
    expect(screen.getByRole("img", { name: "Cannot drop here" })).toBeDefined();
    touchEnd(row);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(props.onTransfer).not.toHaveBeenCalled();
  });

  it("switches to another tab the finger rests on, not before the time, and drops onto it", () => {
    const { props, touchStart, touchMove, touchEnd } = setup();
    const row = touchStart(1);
    touchMove(row, screen.getByRole("tab", { name: "Tab r1" }));
    act(() => {
      vi.advanceTimersByTime(SPRING_LOAD_MS - 100);
    });
    // Leaving before the time opens nothing, coming back counts again.
    touchMove(row, docs());
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(props.onSpringLoad).not.toHaveBeenCalled();
    touchMove(row, screen.getByRole("tab", { name: "Tab r1" }));
    act(() => {
      vi.advanceTimersByTime(SPRING_LOAD_MS);
    });
    expect(props.onSpringLoad).toHaveBeenCalledExactlyOnceWith("r1");
    touchEnd(row);
    fireEvent.click(screen.getByRole("menuitem", { name: "Move here" }));
    expect(props.onTransfer).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ targetDir: dst, mode: "move" }),
    );
  });

  it("closes the menu without a transfer on Cancel", () => {
    const { props, touchStart, touchMove, touchEnd } = setup();
    const row = touchStart(1);
    touchMove(row, docs());
    touchEnd(row);
    fireEvent.click(screen.getByRole("menuitem", { name: "Cancel" }));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(props.onTransfer).not.toHaveBeenCalled();
    expect(props.onTouchChoice).not.toHaveBeenCalled();
  });

  it("closes the menu without a transfer when dismissed", () => {
    const { props, touchStart, touchMove, touchEnd } = setup();
    const row = touchStart(1);
    touchMove(row, docs());
    touchEnd(row);
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "Copy here" }), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(props.onTransfer).not.toHaveBeenCalled();
  });
});
