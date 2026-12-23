// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FileList } from "./file-list.tsx";
import type { FileListRow, RowLeading } from "./file-row.tsx";
import { UiRoot } from "./ui-root.tsx";

afterEach(cleanup);

const row = (name: string, overrides: Partial<FileListRow> = {}): FileListRow => ({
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
});

function list(rows: readonly FileListRow[], variant: "details" | "compact") {
  render(
    <UiRoot input={variant === "details" ? "fine" : "coarse"} theme="light">
      <FileList
        label="Files"
        rows={rows}
        cursorIndex={0}
        active
        columns={{ name: "Name", ext: "Ext", size: "Size", mtime: "Modified" }}
        sort={{ key: "name", dir: "asc" }}
        focusToken={0}
        variant={variant}
        onRowClick={() => undefined}
        onRowOpen={() => undefined}
        onSortClick={() => undefined}
        onFocus={() => undefined}
        onPageSize={() => undefined}
      />
    </UiRoot>,
  );
}

describe("row decorations", () => {
  it.each(["details", "compact"] as const)(
    "%s: draw a row's leading visual in place of its icon, handing it the icon and its size",
    (variant) => {
      const seen: (string | undefined)[] = [];
      const leading: RowLeading = (icon, className) => {
        seen.push(className);
        return (
          <span role="img" aria-label="Decoration">
            {icon}
          </span>
        );
      };
      list([row("a.jpg", { leading }), row("b.txt")], variant);
      expect(screen.getAllByRole("img", { name: "Decoration", hidden: true })).toHaveLength(1);
      // The decoration got the icon it replaces; the other row draws its icon as before.
      expect(screen.getAllByTestId("file-type-icon")).toHaveLength(2);
      expect(seen.every((className) => className === undefined || className.length > 0)).toBe(true);
    },
  );
});
