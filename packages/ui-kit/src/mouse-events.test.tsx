// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FINE_METRICS } from "./density.ts";
import { FileList, type ListPointerEvent } from "./file-list.tsx";
import type { MenuAnchor } from "./menu.tsx";
import { PathBar } from "./path-bar.tsx";
import { TabStrip } from "./tab-strip.tsx";
import { rowsOf } from "./test-support/rows-of.ts";
import { UiRoot } from "./ui-root.tsx";

// The mouse in lists, tab strips and the path row (owner decision 2026-12-20).

afterEach(cleanup);

const ROW = FINE_METRICS.rowHeight;

function renderList(events: ListPointerEvent[]) {
  const rows = ["a", "b", "c"].map((name) => ({
    id: name,
    name,
    ext: "",
    size: "",
    modified: "",
    kind: "file" as const,
    icon: "file" as const,
    selected: false,
    hidden: false,
  }));
  render(
    <UiRoot input="fine" theme="system">
      <FileList
        label="Files"
        {...rowsOf(rows)}
        cursorIndex={0}
        cursorAsked={0}
        active
        columns={{ name: "Name", ext: "Ext", size: "Size", mtime: "Modified" }}
        sort={{ key: "name", dir: "asc" }}
        focusToken={0}
        onRowClick={() => undefined}
        onRowOpen={() => undefined}
        onSortClick={() => undefined}
        onFocus={() => undefined}
        onPageSize={() => undefined}
        onListPointer={(event) => events.push(event)}
      />
    </UiRoot>,
  );
  const list = screen.getByRole("listbox", { name: "Files" });
  vi.spyOn(list, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 300, 10 * ROW));
  return list;
}

describe("FileList with a mouse", () => {
  it("reports presses, moves with a button held and releases with the row under the pointer", () => {
    const events: ListPointerEvent[] = [];
    const list = renderList(events);
    const at = (row: number) => ({ clientX: 20, clientY: 100 + row * ROW + 2, pointerType: "mouse" });
    fireEvent.pointerDown(list, { ...at(0), button: 2, buttons: 2, pointerId: 1 });
    fireEvent.pointerMove(list, { ...at(1), button: -1, buttons: 2, pointerId: 1 });
    fireEvent.pointerMove(list, { ...at(2), button: -1, buttons: 0, pointerId: 1 });
    fireEvent.pointerUp(list, { ...at(5), button: 2, buttons: 0, pointerId: 1 });
    expect(events.map(({ phase, index, button }) => `${phase} ${index} ${button}`)).toEqual([
      "down 0 2",
      "move 1 -1",
      "up null 2",
    ]);
  });

  it("leaves fingers to their gestures and keeps the browser's menu and autoscroll away", () => {
    const events: ListPointerEvent[] = [];
    const list = renderList(events);
    fireEvent.pointerDown(list, { clientY: 110, button: 0, pointerType: "touch" });
    expect(events).toEqual([]);
    expect(fireEvent.pointerDown(list, { clientY: 110, button: 1, pointerType: "mouse" })).toBe(false);
    expect(fireEvent.contextMenu(screen.getByRole("option", { name: "a" }))).toBe(false);
  });
});

describe("TabStrip with a mouse", () => {
  it("closes a tab with the middle button and opens its menu at the pointer", () => {
    const log: string[] = [];
    let anchor: MenuAnchor | undefined;
    // UiRoot keeps the browser's menu away (`browser-menu-guard.ts`).
    render(
      <UiRoot input="fine" theme="system">
        <TabStrip
          label="Tabs"
          tabs={[
            { id: "t1", label: "Movies", locked: false },
            { id: "t2", label: "Music", locked: false },
          ]}
          activeTabId="t1"
          lockedLabel="locked"
          newTabLabel="New tab"
          panelActive
          closeLabel={(tabLabel) => `Close ${tabLabel}`}
          onActivate={(id) => log.push(`activate ${id}`)}
          onNewTab={() => undefined}
          onTabClose={(id) => log.push(`close ${id}`)}
          onTabMenu={(id, at) => {
            log.push(`menu ${id}`);
            anchor = at;
          }}
        />
      </UiRoot>,
    );
    const music = screen.getByRole("tab", { name: "Music" });
    expect(fireEvent.pointerDown(music, { button: 1 })).toBe(false);
    fireEvent(music, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
    expect(fireEvent.contextMenu(music, { clientX: 30, clientY: 12 })).toBe(false);
    expect(log).toEqual(["close t2", "menu t2"]);
    expect(anchor?.getBoundingClientRect()).toMatchObject({ x: 30, y: 12 });
    expect(fireEvent.contextMenu(screen.getByRole("tablist", { name: "Tabs" }))).toBe(false);
  });
});

describe("PathBar with a mouse", () => {
  it("opens the app's path menu at the pointer instead of the browser's menu", () => {
    const opened: unknown[] = [];
    render(
      <PathBar
        label="Path"
        crumbs={[{ id: "0", label: "Roots" }]}
        text="/"
        editLabel="Edit path"
        inputLabel="Path text"
        onCrumb={() => undefined}
        onSubmit={() => undefined}
        editToken={0}
        onDone={() => undefined}
        onContextMenu={(point) => opened.push(point)}
      />,
    );
    const nav = screen.getByRole("navigation", { name: "Path" });
    expect(fireEvent.contextMenu(nav, { clientX: 40, clientY: 12 })).toBe(false);
    expect(opened).toEqual([{ x: 40, y: 12 }]);
  });
});
