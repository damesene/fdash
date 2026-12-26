// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileList, type FileListRow } from "./file-list.tsx";
import { InlineNameEditor, type InlineNameEditorProps } from "./inline-name-editor.tsx";
import { rowsOf } from "./test-support/rows-of.ts";

afterEach(cleanup);

function props(overrides: Partial<InlineNameEditorProps> = {}): InlineNameEditorProps {
  return {
    label: "New name",
    value: "report.final.pdf",
    range: { start: 0, end: 12 },
    onChange: vi.fn(),
    onSubmit: vi.fn(),
    onCancel: vi.fn(),
    onToggleRange: vi.fn(),
    ...overrides,
  };
}

const field = () => screen.getByRole<HTMLInputElement>("textbox", { name: "New name" });

describe("InlineNameEditor", () => {
  it("takes the focus with the given range selected, and applies a new range", () => {
    const given = props();
    const view = render(<InlineNameEditor {...given} />);
    expect(field().ownerDocument.activeElement).toBe(field());
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, 12]);
    view.rerender(<InlineNameEditor {...given} range={{ start: 0, end: 16 }} />);
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, 16]);
  });

  it("submits on Enter, cancels on Escape and asks to toggle on F2, keeping those keys to itself", () => {
    const given = props();
    const outer = vi.fn();
    render(
      // biome-ignore lint/a11y/noStaticElementInteractions: a test listener standing for the list around the editor.
      <div onKeyDown={outer}>
        <InlineNameEditor {...given} />
      </div>,
    );
    expect(fireEvent.keyDown(field(), { key: "Enter" })).toBe(false);
    expect(given.onSubmit).toHaveBeenCalledTimes(1);
    expect(fireEvent.keyDown(field(), { key: "Escape" })).toBe(false);
    expect(given.onCancel).toHaveBeenCalledTimes(1);
    expect(fireEvent.keyDown(field(), { key: "F2" })).toBe(false);
    expect(given.onToggleRange).toHaveBeenCalledWith({ start: 0, end: 12 });
    // Other function keys never reach the browser (F5 reloads); typing keys stay the field's.
    expect(fireEvent.keyDown(field(), { key: "F5" })).toBe(false);
    expect(fireEvent.keyDown(field(), { key: "a", ctrlKey: true })).toBe(true);
    expect(outer).not.toHaveBeenCalled();
  });

  it("reports edits and does not submit while busy", () => {
    const given = props({ busy: true });
    render(<InlineNameEditor {...given} />);
    expect(field().readOnly).toBe(true);
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(given.onSubmit).not.toHaveBeenCalled();
    const editable = props();
    cleanup();
    render(<InlineNameEditor {...editable} />);
    fireEvent.change(field(), { target: { value: "x.pdf" } });
    expect(editable.onChange).toHaveBeenCalledWith("x.pdf");
  });

  it("shows its error as an alert that names the field", () => {
    render(<InlineNameEditor {...props({ error: "An item with this name exists" })} />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("An item with this name exists");
    expect(field().getAttribute("aria-invalid")).toBe("true");
    expect(field().getAttribute("aria-describedby")).toBe(alert.id);
  });

  it("cancels when the focus moves elsewhere on the page", () => {
    const given = props();
    render(
      <>
        <InlineNameEditor {...given} />
        <button type="button">Elsewhere</button>
      </>,
    );
    screen.getByRole("button", { name: "Elsewhere" }).focus();
    expect(given.onCancel).toHaveBeenCalledTimes(1);
  });
});

describe("FileList with an editor", () => {
  const row = (name: string): FileListRow => ({
    id: name,
    name,
    ext: "",
    size: "",
    modified: "",
    kind: "file",
    icon: "file",
    selected: false,
    hidden: false,
  });

  function renderList(editor: boolean, onRowClick = vi.fn()) {
    return (
      <FileList
        label="Files"
        {...rowsOf([row("a.txt"), row("b.txt")])}
        cursorIndex={1}
        cursorAsked={0}
        active
        columns={{ name: "Name", ext: "Ext", size: "Size", mtime: "Modified" }}
        sort={{ key: "name", dir: "asc" }}
        focusToken={0}
        onRowClick={onRowClick}
        onRowOpen={vi.fn()}
        onSortClick={vi.fn()}
        onFocus={vi.fn()}
        onPageSize={vi.fn()}
        {...(editor
          ? { editor: { ...props({ value: "b.txt", range: { start: 0, end: 1 } }), index: 1 } }
          : {})}
      />
    );
  }

  it("edits the name over its row; clicks in the editor do not reach the row; the list takes the focus back", () => {
    const onRowClick = vi.fn();
    const view = render(renderList(true, onRowClick));
    // A text field may not sit inside an option (m6-accessibility item 12): it lies over the row.
    expect(screen.getByRole("listbox", { name: "Files" }).contains(field())).toBe(false);
    fireEvent.click(field());
    expect(onRowClick).not.toHaveBeenCalled();
    field().blur();
    view.rerender(renderList(false, onRowClick));
    const list = screen.getByRole("listbox", { name: "Files" });
    expect(list.ownerDocument.activeElement).toBe(list);
  });
});
