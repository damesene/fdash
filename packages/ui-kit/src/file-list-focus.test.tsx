// @vitest-environment happy-dom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FileList } from "./file-list.tsx";
import { rowsOf } from "./test-support/rows-of.ts";
import { UiRoot } from "./ui-root.tsx";

afterEach(cleanup);

const nothing = () => undefined;

function view(focusToken: number, options: { readonly shown?: boolean; readonly active?: boolean } = {}) {
  const { shown = true, active = true } = options;
  return (
    <UiRoot input="fine" density="compact" theme="system">
      <input aria-label="Elsewhere" />
      {shown ? (
        <FileList
          label="Files"
          {...rowsOf([])}
          cursorIndex={-1}
          cursorAsked={0}
          active={active}
          columns={{ name: "Name", ext: "Ext", size: "Size", mtime: "Modified" }}
          sort={{ key: "name", dir: "asc" }}
          focusToken={focusToken}
          onRowClick={nothing}
          onRowOpen={nothing}
          onSortClick={nothing}
          onFocus={nothing}
          onPageSize={nothing}
        />
      ) : null}
    </UiRoot>
  );
}

const elsewhere = () => screen.getByLabelText("Elsewhere");
const list = () => screen.getByRole("listbox", { name: "Files" });
const focused = () => elsewhere().ownerDocument.activeElement;

describe("the focus of a file list", () => {
  it("is taken at every new token, also the first after 0", () => {
    const { rerender } = render(view(0));
    act(() => elsewhere().focus());
    rerender(view(1));
    expect(focused()).toBe(list());
    act(() => elsewhere().focus());
    rerender(view(1));
    expect(focused()).toBe(elsewhere());
    rerender(view(2));
    expect(focused()).toBe(list());
  });

  it("is taken by a list that appears only when nothing else has it and its panel is active", () => {
    const { rerender } = render(view(1, { shown: false }));
    act(() => elsewhere().focus());
    rerender(view(1));
    expect(focused()).toBe(elsewhere());
    rerender(view(1, { shown: false }));
    act(() => elsewhere().blur());
    rerender(view(1, { active: false }));
    expect(focused()).not.toBe(list());
    rerender(view(1, { shown: false }));
    rerender(view(1));
    expect(focused()).toBe(list());
  });
});
