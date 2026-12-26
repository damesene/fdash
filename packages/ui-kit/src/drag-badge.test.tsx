// @vitest-environment happy-dom
import { cleanup, render, screen, within } from "@testing-library/react";
import { Ban, File, FileMinus, FilePlus } from "lucide-react";
import { afterEach, describe, expect, it } from "vitest";
import { DragBadge } from "./drag-badge.tsx";
import { FileList, type FileListRow } from "./file-list.tsx";
import { fileListRowAt, fileListViewportIn } from "./file-row.tsx";
import { rowsOf } from "./test-support/rows-of.ts";
import { UiRoot } from "./ui-root.tsx";

afterEach(cleanup);

/** The markup of a lucide icon, rendered alone, to compare with the badge's icon. */
function iconMarkup(Svg: typeof FilePlus): string {
  render(<Svg data-testid="drag-icon" />);
  const markup = screen.getByTestId("drag-icon").innerHTML;
  cleanup();
  return markup;
}

/** Whether the badge's icon is exactly the icon whose inner markup is `inner`. */
function hasIcon(label: string, inner: string): boolean {
  return within(screen.getByRole("img", { name: label }))
    .getByTestId("drag-icon")
    .innerHTML.includes(`>${inner}</svg>`);
}

describe("DragBadge", () => {
  it("shows a document with a plus to copy, a minus to move, nothing when the drop asks, a sign where nothing can go", () => {
    const icons = {
      copy: iconMarkup(FilePlus),
      move: iconMarkup(FileMinus),
      ask: iconMarkup(File),
      refused: iconMarkup(Ban),
    };
    for (const mode of ["copy", "move", "ask", "refused"] as const) {
      render(<DragBadge mode={mode} count="3" x={100} y={50} label={`${mode} 3 items`} />);
      const badge = screen.getByRole("img", { name: `${mode} 3 items` });
      expect(badge.textContent).toBe("3");
      for (const other of ["copy", "move", "ask", "refused"] as const) {
        expect(hasIcon(`${mode} 3 items`, icons[other]), `${mode} shows the ${other} icon`).toBe(
          other === mode,
        );
      }
      cleanup();
    }
  });

  it("sits at the pointer", () => {
    render(<DragBadge mode="copy" count="1" x={120} y={40} label="Copy 1 item" />);
    const badge = screen.getByRole("img", { name: "Copy 1 item" });
    expect(badge.style.getPropertyValue("--drag-x")).toBe("120px");
    expect(badge.style.getPropertyValue("--drag-y")).toBe("40px");
  });
});

const row = (name: string): FileListRow => ({
  id: name,
  name,
  ext: "",
  size: "",
  modified: "",
  kind: "directory",
  icon: "folder",
  selected: false,
  hidden: false,
});

describe("FileList while dragging", () => {
  it("frames the drop target row and finds the row under an element", () => {
    const { container } = render(
      <UiRoot input="fine" density="compact" theme="system">
        <FileList
          label="Files in work"
          {...rowsOf([row("a"), row("b"), row("c")])}
          cursorIndex={0}
          cursorAsked={0}
          dropIndex={2}
          active
          columns={{ name: "Name", ext: "Ext", size: "Size", mtime: "Modified" }}
          sort={{ key: "name", dir: "asc" }}
          focusToken={0}
          onRowClick={() => undefined}
          onRowOpen={() => undefined}
          onSortClick={() => undefined}
          onFocus={() => undefined}
          onPageSize={() => undefined}
        />
      </UiRoot>,
    );
    expect(within(screen.getByRole("option", { name: "c" })).getByTestId("drop-target-row")).toBeDefined();
    expect(screen.getAllByTestId("drop-target-row")).toHaveLength(1);
    expect(fileListRowAt(screen.getByRole("option", { name: "b" }))).toBe(1);
    expect(fileListRowAt(screen.getByRole("listbox", { name: "Files in work" }))).toBeNull();
    expect(fileListRowAt(null)).toBeNull();
    // The scrolling list a drag scrolls near its edges.
    expect(fileListViewportIn(container)).toBe(screen.getByRole("listbox", { name: "Files in work" }));
    expect(fileListViewportIn(screen.getByRole("option", { name: "a" }))).toBeNull();
  });
});
