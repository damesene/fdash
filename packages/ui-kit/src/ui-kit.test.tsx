// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { CornerLeftUp } from "lucide-react";
import { afterEach, describe, expect, it } from "vitest";
import { Banner } from "./banner.tsx";
import { COARSE_METRICS, type Density, FINE_METRICS } from "./density.ts";
import { FileList, type FileListProps, type FileListRow } from "./file-list.tsx";
import { FunctionKeyBar } from "./function-key-bar.tsx";
import { IconButton } from "./icon-button.tsx";
import { PathBar } from "./path-bar.tsx";
import { StatusMessage } from "./status-message.tsx";
import { TabStrip } from "./tab-strip.tsx";
import { rowsOf } from "./test-support/rows-of.ts";
import { type InputDensity, UiRoot } from "./ui-root.tsx";

// Component tests find elements by role and accessible name only (docs/testing.md).

afterEach(cleanup);

function row(name: string, overrides: Partial<FileListRow> = {}): FileListRow {
  return {
    id: name,
    name,
    ext: "",
    size: "1 B",
    modified: "",
    kind: "file",
    icon: "file",
    selected: false,
    hidden: false,
    ...overrides,
  };
}

function fileList(
  overrides: Partial<FileListProps> = {},
  root: { readonly input: InputDensity; readonly density?: Density } = { input: "fine" },
) {
  const events: string[] = [];
  const props: FileListProps = {
    label: "Files in Movies",
    ...rowsOf([row("a.mkv"), row("b.mkv", { selected: true }), row("c.mkv")]),
    cursorIndex: 0,
    cursorAsked: 0,
    active: true,
    columns: { name: "Name", ext: "Ext", size: "Size", mtime: "Modified" },
    sort: { key: "name", dir: "asc" },
    focusToken: 0,
    onRowClick: (index, { toggle, range, icon }) =>
      events.push(`click ${index}${toggle ? " toggle" : ""}${range ? " range" : ""}${icon ? " icon" : ""}`),
    onRowOpen: (index) => events.push(`open ${index}`),
    onSortClick: (column) => events.push(`sort ${column}`),
    onFocus: () => events.push("focus"),
    onPageSize: () => undefined,
    ...overrides,
  };
  render(
    <UiRoot input={root.input} density={root.density ?? "compact"} theme="system">
      <FileList {...props} />
    </UiRoot>,
  );
  return events;
}

describe("FileList", () => {
  it("shows extra columns after the fixed ones and reports the rendered rows", () => {
    const ranges: string[] = [];
    fileList({
      ...rowsOf([row("a.mkv", { extra: ["2001"] }), row("b.mkv", { extra: [""] })]),
      extraColumns: [{ id: "movies.year", label: "Year" }],
      onVisibleRange: (first, last) => ranges.push(`${first}-${last}`),
    });
    const list = screen.getByRole("listbox", { name: "Files in Movies" });
    expect(within(list).getByRole("option", { name: "a.mkv" }).textContent).toContain("2001");
    // The header of an extra column is plain text (not sortable), so it is read from the page.
    expect(list.ownerDocument.body.textContent).toContain("Year");
    expect(ranges).toEqual(["0-2"]);
  });

  it("leaves extra columns out of the two-line rows", () => {
    fileList({
      ...rowsOf([row("a.mkv", { extra: ["2001"] })]),
      extraColumns: [{ id: "movies.year", label: "Year" }],
      variant: "compact",
    });
    const text = screen.getByRole("listbox", { name: "Files in Movies" }).ownerDocument.body.textContent;
    expect(text).not.toContain("Year");
    expect(text).not.toContain("2001");
  });

  it("is a listbox of options with selection and the cursor as active descendant", () => {
    fileList({ cursorIndex: 2 });
    const list = screen.getByRole("listbox", { name: "Files in Movies" });
    const options = within(list).getAllByRole("option");
    expect(options.map((option) => option.getAttribute("aria-label"))).toEqual(["a.mkv", "b.mkv", "c.mkv"]);
    expect(within(list).getByRole("option", { name: "b.mkv" }).getAttribute("aria-selected")).toBe("true");
    expect(list.getAttribute("aria-activedescendant")).toBe(
      within(list).getByRole("option", { name: "c.mkv" }).id,
    );
  });

  it("reports clicks with modifiers, double clicks and sorting", () => {
    const events = fileList();
    fireEvent.click(screen.getByRole("option", { name: "b.mkv" }), { ctrlKey: true });
    fireEvent.click(screen.getByRole("option", { name: "c.mkv" }), { shiftKey: true });
    fireEvent.doubleClick(screen.getByRole("option", { name: "a.mkv" }));
    fireEvent.click(screen.getByRole("button", { name: "Size" }));
    expect(events).toEqual(["click 1 toggle", "click 2 range", "open 0", "sort size"]);
  });

  it("renders only a window of a huge listing", () => {
    fileList({ ...rowsOf(Array.from({ length: 10_000 }, (_, index) => row(`f${index}`))) });
    const rendered = screen.getAllByRole("option").length;
    expect(rendered).toBeGreaterThan(10);
    expect(rendered).toBeLessThan(200);
  });

  it("renders the cursor row even outside the window, with its position in the whole list", () => {
    fileList({
      ...rowsOf(Array.from({ length: 10_000 }, (_, index) => row(`f${index}`))),
      cursorIndex: 9_999,
    });
    const list = screen.getByRole("listbox", { name: "Files in Movies" });
    const last = within(list).getByRole("option", { name: "f9999" });
    expect(list.getAttribute("aria-activedescendant")).toBe(last.id);
    expect(last.getAttribute("aria-posinset")).toBe("10000");
    expect(last.getAttribute("aria-setsize")).toBe("10000");
  });

  it("reports the row pressed, and a press on blank space or the header as no row (W-1)", () => {
    const pressed: (number | null)[] = [];
    fileList({ onRowPress: (index) => pressed.push(index) });
    fireEvent.pointerDown(screen.getByRole("option", { name: "c.mkv" }));
    fireEvent.pointerDown(screen.getByRole("listbox", { name: "Files in Movies" }));
    fireEvent.pointerDown(screen.getByRole("button", { name: "Size" }));
    fireEvent.pointerDown(screen.getByRole("option", { name: "a.mkv" }));
    expect(pressed).toEqual([2, null, null, 0]);
  });

  it("sizes rows by input and density, from the numbers theme.css also holds (W-10)", () => {
    const top = (name: string) => screen.getByRole("option", { name }).style.getPropertyValue("--row-top");
    // The second row starts one row height down.
    const height = () => top("b.mkv");
    fileList();
    expect([height(), top("b.mkv")]).toEqual([`${FINE_METRICS.rowHeight}px`, `${FINE_METRICS.rowHeight}px`]);
    cleanup();
    fileList({ variant: "compact" });
    expect(height()).toBe(`${FINE_METRICS.twoLineRowHeight}px`);
    cleanup();
    fileList({}, { input: "coarse" });
    expect(height()).toBe(`${COARSE_METRICS.compact.rowHeight}px`);
    cleanup();
    fileList({ variant: "compact" }, { input: "coarse", density: "comfortable" });
    expect(height()).toBe(`${COARSE_METRICS.comfortable.twoLineRowHeight}px`);
    expect(top("c.mkv")).toBe(`${2 * COARSE_METRICS.comfortable.twoLineRowHeight}px`);
  });

  const AUDIO_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M9 18V5"/></svg>';

  it("shows two-line rows with the date and size, a folder's child count, and an icon that toggles", () => {
    const events = fileList({
      variant: "compact",
      ...rowsOf([
        row("Docs", { kind: "directory", icon: "folder", size: "", modified: "2026-01-02", count: "12" }),
        row("a.mp3", { icon: "file", iconSvg: AUDIO_SVG, modified: "2026-01-03", size: "3 MiB" }),
      ]),
    });
    // A file type's own icon from its plugin is a CSS mask, never inline markup (OQ-7).
    const audio = screen.getByRole("option", { name: "a.mp3" });
    expect(within(audio).getByTestId("plugin-icon").style.getPropertyValue("--fd-glyph-mask")).toContain(
      encodeURIComponent("M9 18V5"),
    );
    expect(audio.innerHTML).not.toContain("M9 18V5");
    const docs = screen.getByRole("option", { name: "Docs" });
    expect(docs.textContent).toBe("Docs2026-01-02(12)");
    expect(screen.getByRole("option", { name: "a.mp3" }).textContent).toBe("a.mp32026-01-03 | 3 MiB");
    // The header with the sort buttons belongs to the details list only.
    expect(screen.queryByRole("button", { name: "Size" })).toBeNull();
    fireEvent.click(within(docs).getByTestId("row-icon"));
    fireEvent.doubleClick(within(docs).getByTestId("row-icon"));
    fireEvent.click(screen.getByRole("option", { name: "a.mp3" }));
    expect(events).toEqual(["click 0 icon", "click 1"]);
  });

  it("draws the active cursor in the active panel's list, with or without focus", () => {
    fileList({ cursorIndex: 0 });
    const list = screen.getByRole("listbox", { name: "Files in Movies" });
    const cursor = () => screen.getByRole("option", { name: "a.mkv" }).getAttribute("data-cursor");
    expect(cursor()).toBe("active");
    fireEvent.focus(list);
    expect(cursor()).toBe("active");
    fireEvent.blur(list);
    expect(cursor()).toBe("active");
  });

  it("draws the inactive cursor in another panel's list, also while it has focus", () => {
    fileList({ cursorIndex: 0, active: false });
    const list = screen.getByRole("listbox", { name: "Files in Movies" });
    const cursor = () => screen.getByRole("option", { name: "a.mkv" }).getAttribute("data-cursor");
    expect(cursor()).toBe("inactive");
    fireEvent.focus(list);
    expect(cursor()).toBe("inactive");
  });

  it("shows the parent row as `..` named Parent folder, with the up icon and no metadata", () => {
    const parent = row("..", {
      id: "t..",
      kind: "parent",
      icon: "parent",
      size: "",
      label: "Parent folder",
      note: "Parent folder",
    });
    render(<CornerLeftUp data-testid="file-type-icon" />);
    const upIcon = screen.getByTestId("file-type-icon").innerHTML;
    cleanup();
    fileList({ ...rowsOf([parent, row("a.mkv")]) });
    const option = screen.getByRole("option", { name: "Parent folder" });
    expect(option.textContent).toBe("..");
    expect(within(option).getByTestId("file-type-icon").innerHTML).toBe(upIcon);
    cleanup();
    fileList({ ...rowsOf([parent, row("a.mkv")]), variant: "compact" });
    expect(screen.getByRole("option", { name: "Parent folder" }).textContent).toBe("..Parent folder");
  });

  it("hands its scrolling element to the app", () => {
    let element: HTMLDivElement | null = null;
    fileList({
      viewportRef: (node) => {
        element = node;
      },
    });
    expect(element).toBe(screen.getByRole("listbox", { name: "Files in Movies" }));
  });
});

describe("TabStrip", () => {
  it("shows tabs with the active one selected and locked tabs named as such", () => {
    const activated: string[] = [];
    render(
      <TabStrip
        label="Left panel tabs"
        tabs={[
          { id: "t1", label: "Movies", locked: false },
          { id: "t2", label: "Music", locked: true },
        ]}
        activeTabId="t1"
        lockedLabel="locked"
        newTabLabel="New tab"
        panelActive
        closeLabel={(tabLabel) => `Close ${tabLabel}`}
        onActivate={(id) => activated.push(id)}
        onNewTab={() => activated.push("new")}
      />,
    );
    const strip = screen.getByRole("tablist", { name: "Left panel tabs" });
    expect(within(strip).getByRole("tab", { name: "Movies" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(within(strip).getByRole("tab", { name: "Music, locked" }));
    fireEvent.click(screen.getByRole("button", { name: "New tab" }));
    expect(activated).toEqual(["t2", "new"]);
  });

  it("shows a tab's icon instead of its title, which stays its name", () => {
    render(
      <TabStrip
        label="Tabs"
        tabs={[{ id: "r", label: "Roots", locked: false, icon: "root" }]}
        activeTabId="r"
        lockedLabel="locked"
        newTabLabel="New tab"
        panelActive
        closeLabel={(tabLabel) => `Close ${tabLabel}`}
        onActivate={() => undefined}
        onNewTab={() => undefined}
      />,
    );
    const tab = screen.getByRole("tab", { name: "Roots" });
    expect(tab.textContent).toBe("");
  });
});

describe("PathBar", () => {
  function pathBar(events: string[], editToken = 0) {
    return (
      <PathBar
        label="Left panel path"
        crumbs={[{ id: "r", label: "Media" }]}
        text="/media"
        editLabel="Edit path"
        inputLabel="Path"
        onCrumb={() => undefined}
        onSubmit={(text) => events.push(`go ${text}`)}
        editToken={editToken}
        onDone={() => events.push("done")}
      />
    );
  }

  it("marks the folder shown among the trail's crumbs and keeps the deeper ones clickable", () => {
    const opened: number[] = [];
    render(
      <PathBar
        label="Left panel path"
        crumbs={["Roots", "Media", "Movies", "Alien"].map((label) => ({ id: label, label }))}
        current={2}
        text="/media/Movies"
        copyText="/media/Movies/Alien"
        editLabel="Edit path"
        inputLabel="Path"
        onCrumb={(index) => opened.push(index)}
        onSubmit={() => undefined}
        editToken={0}
        onDone={() => undefined}
      />,
    );
    const crumbs = screen.getAllByRole("button").slice(0, 4);
    expect(crumbs.map((crumb) => crumb.getAttribute("aria-current"))).toEqual([null, null, "location", null]);
    fireEvent.click(screen.getByRole("button", { name: "Alien" }));
    expect(opened).toEqual([3]);
  });

  it("opens the text field on a new edit token and keeps Escape to itself", () => {
    const events: string[] = [];
    const { rerender } = render(pathBar(events));
    expect(screen.queryByRole("textbox", { name: "Path" })).toBeNull();
    rerender(pathBar(events, 1));
    const input = screen.getByRole("textbox", { name: "Path" });
    const notCancelled = fireEvent.keyDown(input, { key: "Escape" });
    expect(notCancelled).toBe(false);
    expect(screen.queryByRole("textbox", { name: "Path" })).toBeNull();
    expect(events).toEqual(["done"]);
  });

  it("shows breadcrumbs and submits an edited path", () => {
    const events: string[] = [];
    render(
      <PathBar
        label="Left panel path"
        crumbs={[
          { id: "r", label: "Roots" },
          { id: "d", label: "Media" },
          { id: "m", label: "Movies" },
        ]}
        text="/media/Movies"
        editLabel="Edit path"
        inputLabel="Path"
        onCrumb={(index) => events.push(`crumb ${index}`)}
        onSubmit={(text) => events.push(`go ${text}`)}
        editToken={0}
        onDone={() => events.push("done")}
      />,
    );
    const nav = screen.getByRole("navigation", { name: "Left panel path" });
    expect(within(nav).getByRole("button", { name: "Movies" }).getAttribute("aria-current")).toBe("location");
    // The crumbs read like a path: the top crumb is its `/`, named by its label; later folders are
    // separated by `/`.
    expect(within(nav).getByRole("button", { name: "Roots" }).textContent).toBe("/");
    expect(within(nav).getByRole("button", { name: "Media" }).textContent).toBe("Media");
    expect(nav.textContent).toBe("/Media/Movies");
    fireEvent.click(within(nav).getByRole("button", { name: "Roots" }));
    fireEvent.click(within(nav).getByRole("button", { name: "Media" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit path" }));
    const input = screen.getByRole("textbox", { name: "Path" });
    fireEvent.change(input, { target: { value: "/media/Music" } });
    fireEvent.submit(input);
    expect(events).toEqual(["crumb 0", "crumb 1", "done", "go /media/Music"]);
  });
  it("ends with what its end slot holds, before the path menu", () => {
    render(
      <PathBar
        label="Left panel path"
        crumbs={[{ id: "r", label: "Media" }]}
        text="/media"
        editLabel="Edit path"
        inputLabel="Path"
        onCrumb={() => undefined}
        onSubmit={() => undefined}
        editToken={0}
        onDone={() => undefined}
        end={<IconButton label="Extra">x</IconButton>}
        menu={{ label: "Path actions", onOpen: () => undefined }}
      />,
    );
    const buttons = screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"));
    expect(buttons.slice(-2)).toEqual(["Extra", "Path actions"]);
  });
});

describe("FunctionKeyBar and Banner", () => {
  it("draws the key, the command's icon and the label, named by the key and the label (M4-27)", () => {
    render(
      <FunctionKeyBar
        label="Function keys"
        keys={[
          { key: "F5", label: "Copy", icon: "copy", enabled: true, id: "entry.copy" },
          { key: "F9", label: "Plain", enabled: true, id: "entry.plain" },
        ]}
        onSelect={() => undefined}
      />,
    );
    const copy = screen.getByRole("button", { name: "F5 Copy" });
    expect(copy.textContent).toBe("F5 Copy");
    expect(within(copy).getByTestId("leading-icon").getAttribute("aria-hidden")).toBe("true");
    expect(within(screen.getByRole("button", { name: "F9 Plain" })).queryByTestId("leading-icon")).toBeNull();
  });

  it("runs enabled function keys and offers the banner action", () => {
    const ran: string[] = [];
    render(
      <>
        <FunctionKeyBar
          label="Function keys"
          keys={[
            { key: "F3", label: "View", enabled: false, id: "entry.view" },
            { key: "F5", label: "Copy", enabled: true, id: "entry.copy" },
          ]}
          onSelect={(id) => ran.push(id)}
        />
        <Banner
          message="A new version is available."
          actionLabel="Reload"
          onAction={() => ran.push("reload")}
        />
      </>,
    );
    const bar = screen.getByRole("toolbar", { name: "Function keys" });
    expect(within(bar).getByRole("button", { name: /View/ })).toHaveProperty("disabled", true);
    fireEvent.click(within(bar).getByRole("button", { name: /Copy/ }));
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(ran).toEqual(["entry.copy", "reload"]);
  });
});

describe("StatusMessage", () => {
  it("announces errors as alerts and other messages as status", () => {
    render(<StatusMessage tone="error" text="Offline" detail="Retrying" />);
    expect(screen.getByRole("alert").textContent).toContain("Retrying");
    cleanup();
    render(<StatusMessage tone="info" text="Loading" />);
    expect(screen.getByRole("status").textContent).toContain("Loading");
  });
});

describe("PathBar with a menu", () => {
  it("copies the exact text form when all crumbs are copied, a part as shown", () => {
    render(
      <PathBar
        label="Left panel path"
        crumbs={[
          { id: "r", label: "Roots" },
          { id: "d", label: "media" },
          { id: "m", label: "50% off" },
        ]}
        text="/media/50%25 off"
        editLabel="Edit path"
        inputLabel="Path"
        onCrumb={() => undefined}
        onSubmit={() => undefined}
        editToken={0}
        onDone={() => undefined}
      />,
    );
    const nav = screen.getByRole("navigation", { name: "Left panel path" });
    const copied = (target: Node): string => {
      target.ownerDocument?.getSelection()?.selectAllChildren(target);
      let data = "";
      const clipboardData = { setData: (_type: string, value: string) => (data = value) };
      fireEvent.copy(nav, { clipboardData });
      return data;
    };
    expect(copied(nav)).toBe("/media/50%25 off");
    // A part of the crumbs keeps the browser's own copy.
    expect(copied(within(nav).getByRole("button", { name: "media" }))).toBe("");
  });

  it("shows the roots crumb as a slash and offers the path menu", () => {
    const events: string[] = [];
    render(
      <PathBar
        label="Path"
        crumbs={[
          { id: "r", label: "Roots" },
          { id: "m", label: "media" },
        ]}
        text="/media"
        editLabel="Edit path"
        inputLabel="Path text"
        onCrumb={(index) => events.push(`crumb ${index}`)}
        onSubmit={() => undefined}
        editToken={0}
        onDone={() => undefined}
        menu={{ label: "Path menu", onOpen: () => events.push("menu") }}
      />,
    );
    const nav = screen.getByRole("navigation", { name: "Path" });
    const home = within(nav).getByRole("button", { name: "Roots" });
    expect(home.textContent).toBe("/");
    fireEvent.click(home);
    fireEvent.click(screen.getByRole("button", { name: "Path menu" }));
    expect(events).toEqual(["crumb 0", "menu"]);
  });
});
