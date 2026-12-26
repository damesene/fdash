// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listMetrics } from "./density.ts";
import { FileList, type FileListProps, type FileListRow } from "./file-list.tsx";
import { thumbnailLeading } from "./row-thumbnail.tsx";
import { UiRoot } from "./ui-root.tsx";

/** The elements of rows that went out of view draw others (`row-slots.ts`): nothing of one file may stay in them. */

const VISIBLE = 10;
const VIEWS = [
  { variant: "details", input: "fine" },
  { variant: "details", input: "coarse" },
  { variant: "compact", input: "fine" },
  { variant: "compact", input: "coarse" },
] as const;
type View = (typeof VIEWS)[number];

function heightOf({ variant, input }: View): number {
  const metrics = listMetrics(input, "compact");
  return variant === "compact" ? metrics.twoLineRowHeight : metrics.rowHeight;
}

let viewHeight = 0;
beforeEach(() => {
  // There is no layout here: every element is as high as ten rows.
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => viewHeight);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const nothing = () => undefined;

/** A decoration with a state of its own: the file it was drawn for first. */
function Remembers({ file }: { readonly file: string }) {
  const [first] = useState(file);
  return <span role="img" aria-label={first} />;
}

/** Rows of all looks, so that neighbours in the same element differ in everything a row can have. */
function rowAt(index: number): FileListRow {
  const has = (every: number) => index % every === 0;
  return {
    id: `row-${index}`,
    name: `file ${index}`,
    ext: has(2) ? "txt" : "",
    size: has(3) ? "" : `${index} B`,
    modified: has(5) ? "" : `day ${index}`,
    kind: has(4) ? "directory" : "file",
    icon: has(4) ? "folder" : "file",
    selected: has(7),
    hidden: has(11),
    ...(has(3) ? { secondary: `volume ${index}`, count: `${index}` } : {}),
    ...(has(5) ? { description: `about ${index}`, note: `note ${index}` } : {}),
    ...(has(13) ? { label: `label ${index}` } : {}),
    ...(has(6) ? { iconSvg: `<svg id="${index}"/>` } : {}),
    ...(has(9) ? { leading: thumbnailLeading({ src: `/r/${index}`, placeholder: `/p/${index}` }) } : {}),
  };
}

function setup(view: View, more: Partial<FileListProps> = {}) {
  viewHeight = VISIBLE * heightOf(view);
  const element = (props: Partial<FileListProps>) => (
    <UiRoot input={view.input} density="compact" theme="light">
      <FileList
        label="Files"
        count={1000}
        rowAt={rowAt}
        cursorIndex={0}
        cursorAsked={0}
        active
        columns={{ name: "Name", ext: "Ext", size: "Size", mtime: "Modified" }}
        sort={{ key: "name", dir: "asc" }}
        focusToken={0}
        variant={view.variant}
        onRowClick={nothing}
        onRowOpen={nothing}
        onSortClick={nothing}
        onFocus={nothing}
        onPageSize={nothing}
        {...props}
      />
    </UiRoot>
  );
  let shown = more;
  const { rerender, unmount } = render(element(shown));
  const list = () => screen.getByRole("listbox", { name: "Files" });
  return {
    list,
    unmount,
    /** Draws with other props beside those before. */
    show: (props: Partial<FileListProps>) => {
      shown = { ...shown, ...props };
      rerender(element(shown));
    },
    scrollTo: (row: number) => {
      fireEvent.scroll(list(), { target: { scrollTop: row * heightOf(view) } });
    },
    row: (index: number) =>
      within(list())
        .getAllByRole("option")
        .find((option) => option.getAttribute("aria-posinset") === `${index + 1}`) as HTMLElement,
    rows: () => within(list()).getAllByRole("option"),
  };
}

/** What a list says and shows, without the numbers React makes for its ids; the order of attributes means nothing. */
const drawing = (list: HTMLElement) =>
  list.outerHTML.replaceAll(/"[^" ]*-row-/g, '"row-').replaceAll(/(?: [\w:-]+="[^"]*")+/g, (attributes) =>
    [...attributes.matchAll(/ [\w:-]+="[^"]*"/g)]
      .map(([attribute]) => attribute)
      .sort()
      .join(""),
  );

describe.each(VIEWS)("rows drawn in used elements: $variant, $input", (view) => {
  it("are the elements of the rows that went away", () => {
    const it = setup(view);
    const before = new Set(it.rows());
    it.scrollTo(500);
    const after = it.rows();
    expect(after.length).toBeGreaterThan(VISIBLE);
    expect(after.filter((row) => before.has(row)).length).toBeGreaterThan(VISIBLE);
    expect(it.row(500).getAttribute("aria-label")).toBe("file 500");
  });

  it("look and read as in a new list: names, marks, cursor, drop frame, icons, plugin columns", () => {
    const states: Partial<FileListProps>[] = [
      { cursorIndex: 503, dropIndex: 505 },
      { cursorIndex: 507, dropIndex: -1, active: false },
      // A plugin's column whose texts come late, for some rows only.
      {
        extraColumns: [{ id: "x", label: "X" }],
        drawnRow: (row, index) => ({ ...row, extra: [index % 2 === 0 ? `late ${index}` : ""] }),
      },
      { drawnRow: (row, index) => ({ ...row, selected: index % 3 === 0 }) },
    ];
    const used = setup(view, { cursorIndex: 2, dropIndex: 4 });
    const drawings: string[] = [];
    let props: Partial<FileListProps> = {};
    for (const [at, state] of states.entries()) {
      used.scrollTo(10 * at);
      used.scrollTo(500);
      used.show(state);
      used.scrollTo(505 + at);
      drawings.push(drawing(used.list()));
    }
    used.unmount();
    for (const [at, state] of states.entries()) {
      props = { ...props, ...state };
      const fresh = setup(view, props);
      fresh.scrollTo(505 + at);
      expect(drawings[at]).toBe(drawing(fresh.list()));
      fresh.unmount();
    }
  });

  it("leave a row in view its own element, scrolled a little or with a new file above it", () => {
    const it = setup(view);
    it.scrollTo(500);
    const [near, far] = [it.row(500), it.row(505)];
    it.scrollTo(503);
    expect(it.row(505)).toBe(far);
    it.show({ rowAt: (index) => (index === 0 ? { ...rowAt(0), id: "new" } : rowAt(index - 1)), count: 1001 });
    expect(it.row(501)).toBe(near);
    expect(it.row(506)).toBe(far);
  });

  it("leave the cursor its element, which the list names, wherever it is scrolled to", () => {
    const it = setup(view, { cursorIndex: 3 });
    const cursor = it.row(3);
    for (const row of [500, 40, 7, 0, 900]) {
      it.scrollTo(row);
      expect(it.row(3)).toBe(cursor);
      expect(it.list().getAttribute("aria-activedescendant")).toBe(cursor.id);
      expect(it.rows().filter(({ id }) => id === cursor.id)).toHaveLength(1);
      expect(it.rows().filter((each) => each.hasAttribute("data-cursor"))).toEqual([cursor]);
    }
  });

  it("are not the one that was pressed: a click, a drag or a held finger never reaches another file", () => {
    const [onRowClick, onRowOpen] = [vi.fn(), vi.fn()];
    const it = setup(view, { onRowClick, onRowOpen });
    const pressed = it.row(5);
    fireEvent.pointerDown(pressed);
    it.scrollTo(500);
    expect(it.rows()).not.toContain(pressed);
    expect(pressed.isConnected).toBe(false);
    fireEvent.click(pressed);
    fireEvent.doubleClick(pressed);
    expect(onRowClick).not.toHaveBeenCalled();
    expect(onRowOpen).not.toHaveBeenCalled();
    // The next press holds another row.
    const next = it.row(502);
    fireEvent.pointerDown(next);
    it.scrollTo(800);
    expect(next.isConnected).toBe(false);
  });

  it("start with nothing a decoration remembers of another file", () => {
    const it = setup(view, {
      drawnRow: (row, index) => ({
        ...row,
        selected: false,
        leading: () => <Remembers file={`${index}`} />,
      }),
    });
    it.scrollTo(500);
    for (const row of it.rows())
      expect(`${Number(within(row).getByRole("img", { hidden: true }).getAttribute("aria-label")) + 1}`).toBe(
        row.getAttribute("aria-posinset"),
      );
  });

  it("wait for their own picture, and one that comes late or fails for another file changes nothing", () => {
    const onFailed = vi.fn();
    const it = setup(view, {
      drawnRow: (row, index) => ({
        ...row,
        selected: false,
        leading: thumbnailLeading({ src: `/r/${index}`, placeholder: `/p/${index}`, onFailed }),
      }),
    });
    const pictures = (index: number) =>
      within(it.row(index)).getAllByRole<HTMLImageElement>("presentation", { hidden: true });
    const stateOf = (index: number) => within(it.row(index)).getByTestId("row-thumbnail").dataset.state;
    const [loaded, late, broken] = [1, 2, 3].map((index) => pictures(index)[1] as HTMLImageElement);
    fireEvent.load(loaded as HTMLImageElement);
    expect(stateOf(1)).toBe("loaded");
    it.scrollTo(500);
    fireEvent.load(late as HTMLImageElement);
    fireEvent.error(broken as HTMLImageElement);
    expect(onFailed).not.toHaveBeenCalled();
    for (let index = 500; index < 510; index += 1) {
      expect(stateOf(index)).toBe("loading");
      expect(pictures(index).map((each) => each.getAttribute("src"))).toEqual([`/p/${index}`, `/r/${index}`]);
    }
  });

  it("leave a name being edited its field, focus and selection", () => {
    const it = setup(view, {
      cursorIndex: 5,
      editor: {
        index: 5,
        label: "New name",
        value: "typed",
        range: { start: 0, end: 5 },
        onChange: nothing,
        onSubmit: nothing,
        onCancel: nothing,
        onToggleRange: nothing,
      },
    });
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: "New name" });
    field.setSelectionRange(2, 3);
    for (const row of [500, 20, 0]) {
      it.scrollTo(row);
      expect(screen.getByRole("textbox", { name: "New name" })).toBe(field);
      expect(field.ownerDocument.activeElement).toBe(field);
      expect([field.value, field.selectionStart, field.selectionEnd]).toEqual(["typed", 2, 3]);
    }
  });
});
