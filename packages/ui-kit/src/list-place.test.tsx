// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listMetrics } from "./density.ts";
import { FileList } from "./file-list.tsx";
import type { ListPlace, ListPlaces } from "./list-place.ts";
import { rowsOf } from "./test-support/rows-of.ts";
import { UiRoot } from "./ui-root.tsx";

const { rowHeight, twoLineRowHeight } = listMetrics("fine", "compact");
const VISIBLE = 10;

// There is no layout here: every element is as high as ten rows, or as `resizeTo` says.
let viewHeight = 0;
let reportSizes: () => void = () => undefined;
beforeEach(() => {
  viewHeight = VISIBLE * rowHeight;
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => viewHeight);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(report: () => void) {
        reportSizes = report;
      }
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The browser says that the list has another height. */
function resizeTo(rows: number, height = rowHeight): void {
  viewHeight = rows * height;
  act(() => reportSizes());
}

const nothing = () => undefined;

interface Shown {
  readonly id: string;
  readonly content?: string;
  readonly rows?: number;
  readonly cursor?: number;
  readonly twoLine?: boolean;
  readonly asked?: number;
  /** The rows by name; without it `rows` of them, "row 0" and on. */
  readonly names?: readonly string[];
}

const NAMES = Array.from({ length: 100 }, (_, index) => `row ${index}`);

/** An app that shows one list at a time, or none. */
function app() {
  const kept = new Map<string, ListPlace>();
  const places: ListPlaces = { get: (id) => kept.get(id), set: (id, place) => void kept.set(id, place) };
  const view = (shown: Shown | null) => (
    <UiRoot input="fine" density="compact" theme="system">
      {shown === null ? null : (
        <FileList
          label="Files"
          {...rowsOf(
            (shown.names ?? NAMES.slice(0, shown.rows ?? 100)).map((name) => ({
              id: name,
              name,
              ext: "",
              size: "",
              modified: "",
              kind: "file" as const,
              icon: "file" as const,
              selected: false,
              hidden: false,
            })),
          )}
          cursorIndex={shown.cursor ?? 0}
          cursorAsked={shown.asked ?? 0}
          active
          columns={{ name: "Name", ext: "Ext", size: "Size", mtime: "Modified" }}
          sort={{ key: "name", dir: "asc" }}
          focusToken={0}
          variant={shown.twoLine === true ? "compact" : "details"}
          onRowClick={nothing}
          onRowOpen={nothing}
          onSortClick={nothing}
          onFocus={nothing}
          onPageSize={nothing}
          place={{ id: shown.id, content: shown.content ?? "folder", places }}
        />
      )}
    </UiRoot>
  );
  const { rerender } = render(view(null));
  const list = () => screen.getByRole("listbox", { name: "Files" });
  return {
    show: (shown: Shown | null) => rerender(view(shown)),
    scrollTo: (row: number, shown: Shown) => {
      list().scrollTop = row * rowHeight;
      // The browser reports the scrolling, and the list is drawn again.
      rerender(view(shown));
    },
    userScrollsTo: (row: number) => {
      fireEvent.scroll(list(), { target: { scrollTop: row * rowHeight } });
    },
    top: (height = rowHeight) => list().scrollTop / height,
  };
}

describe("the place of a list", () => {
  it("is back after something else was shown, with a cursor out of view left there", () => {
    const it = app();
    it.show({ id: "a" });
    it.scrollTo(40.5, { id: "a" });
    it.show(null);
    it.show({ id: "a" });
    expect(it.top()).toBe(40.5);
  });

  it("belongs to one list: another one in the same place starts at its own", () => {
    const it = app();
    it.show({ id: "a" });
    it.scrollTo(40, { id: "a" });
    it.show({ id: "b" });
    expect(it.top()).toBe(0);
    it.scrollTo(20, { id: "b" });
    it.show({ id: "a" });
    expect(it.top()).toBe(40);
    it.show({ id: "b" });
    expect(it.top()).toBe(20);
  });

  it("brings a cursor into view that moved meanwhile", () => {
    const it = app();
    it.show({ id: "a", cursor: 42 });
    it.scrollTo(40, { id: "a", cursor: 42 });
    it.show(null);
    it.show({ id: "a", cursor: 45 });
    expect(it.top()).toBe(40);
    it.show(null);
    it.show({ id: "a", cursor: 60 });
    expect(it.top()).toBe(60 + 1 - VISIBLE);
  });

  it("waits for the rows, and is dropped when the tab shows another folder", () => {
    const it = app();
    it.show({ id: "a" });
    it.scrollTo(40, { id: "a" });
    it.show(null);
    it.show({ id: "a", rows: 0, cursor: -1 });
    it.show(null);
    it.show({ id: "a", rows: 0, cursor: -1 });
    it.show({ id: "a" });
    expect(it.top()).toBe(40);
    it.show(null);
    it.show({ id: "a", content: "other folder" });
    expect(it.top()).toBe(0);
  });

  it("is a row, not a distance: rows of another height show the same one", () => {
    const it = app();
    it.show({ id: "a" });
    it.scrollTo(40, { id: "a" });
    it.show(null);
    it.show({ id: "a", twoLine: true });
    expect(it.top(twoLineRowHeight)).toBe(40);
  });

  it("keeps the row at the top when the rows get another height, and the cursor out of view with it", () => {
    const it = app();
    it.show({ id: "a" });
    it.userScrollsTo(40);
    it.show({ id: "a", twoLine: true });
    expect(it.top(twoLineRowHeight)).toBe(40);
    it.show({ id: "a" });
    expect(it.top()).toBe(40);
  });

  it("stays when the list itself gets another height, also right after its rows did", () => {
    const it = app();
    it.show({ id: "a" });
    it.userScrollsTo(40);
    resizeTo(VISIBLE - 2);
    expect(it.top()).toBe(40);
    resizeTo(VISIBLE);
    expect(it.top()).toBe(40);
    // Larger touch sizes: the bars around the list grow as well.
    it.show({ id: "a", twoLine: true });
    resizeTo(VISIBLE - 1, twoLineRowHeight);
    expect(it.top(twoLineRowHeight)).toBe(40);
  });

  it("keeps a cursor in view that a lower list would hide, and follows one that moves", () => {
    const it = app();
    it.show({ id: "a", cursor: 40 + VISIBLE - 1 });
    it.userScrollsTo(40);
    resizeTo(VISIBLE - 2);
    expect(it.top()).toBe(42);
    it.show({ id: "a", cursor: 3 });
    expect(it.top()).toBe(3);
  });

  it.each([
    ["first", 0, 0],
    ["last", 99, 100 - VISIBLE],
  ] as const)("shows a cursor asked for again on the %s row, where it stays", (_, cursor, top) => {
    const it = app();
    it.show({ id: "a", cursor });
    it.userScrollsTo(40);
    it.show({ id: "a", cursor, asked: 1 });
    expect(it.top()).toBe(top);
    // Asked for once: scrolled away again it stays away, whatever else changes.
    it.userScrollsTo(40);
    it.show({ id: "a", cursor, asked: 1 });
    resizeTo(VISIBLE - 2);
    expect(it.top()).toBe(40);
    // Another list's number says nothing about this one.
    it.show({ id: "b", cursor, asked: 7 });
    it.show({ id: "a", cursor, asked: 1 });
    expect(it.top()).toBe(40);
  });

  it("keeps its rows in view when others come or go above them, with the cursor out of view left there", () => {
    const it = app();
    it.show({ id: "a", cursor: 5 });
    it.userScrollsTo(40.5);
    const more = ["new 0", "new 1", ...NAMES];
    it.show({ id: "a", cursor: 7, names: more });
    expect(it.top()).toBe(42.5);
    it.show({ id: "a", cursor: 5 });
    expect(it.top()).toBe(40.5);
    // Behind another tab meanwhile.
    it.show(null);
    it.show({ id: "a", cursor: 7, names: more });
    expect(it.top()).toBe(42.5);
    // The row under the cursor went away, and the next one is under it.
    it.show({ id: "a", cursor: 7, names: more.toSpliced(7, 1) });
    expect(it.top()).toBe(41.5);
  });

  it("stays at its start when rows come there", () => {
    const it = app();
    it.show({ id: "a", cursor: 0 });
    it.show({ id: "a", cursor: 1, names: ["new", ...NAMES] });
    expect(it.top()).toBe(0);
  });

  it("keeps a cursor in view that stands below a new row, and follows one that moves to another row then", () => {
    const it = app();
    it.show({ id: "a", cursor: 45 });
    it.userScrollsTo(40);
    const names = ["new", ...NAMES];
    it.show({ id: "a", cursor: 46, names });
    expect(it.top()).toBe(41);
    it.show({ id: "a", cursor: 60, names });
    expect(it.top()).toBe(60 + 1 - VISIBLE);
  });

  it("keeps the row at its number when it went away itself, and shows the cursor in another order", () => {
    const it = app();
    it.show({ id: "a", cursor: 5 });
    it.userScrollsTo(40);
    it.show({ id: "a", cursor: 5, names: NAMES.toSpliced(40, 1) });
    expect(it.top()).toBe(40);
    it.show({ id: "a", cursor: 94, content: "folder, turned around", names: NAMES.toReversed() });
    expect(it.top()).toBe(94 + 1 - VISIBLE);
  });

  it("keeps a cursor in view that would leave it with higher rows", () => {
    const it = app();
    it.show({ id: "a", cursor: 40 + VISIBLE - 1 });
    it.userScrollsTo(40);
    it.show({ id: "a", cursor: 40 + VISIBLE - 1, twoLine: true });
    expect(it.top(twoLineRowHeight)).toBeCloseTo(40 + VISIBLE - (VISIBLE * rowHeight) / twoLineRowHeight, 5);
  });
});
