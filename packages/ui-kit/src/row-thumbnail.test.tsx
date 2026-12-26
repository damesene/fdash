// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FileList, type FileListRow } from "./file-list.tsx";
import { thumbnailLeading } from "./row-thumbnail.tsx";
import { rowsOf } from "./test-support/rows-of.ts";
import { UiRoot } from "./ui-root.tsx";

afterEach(cleanup);

/** The thumbnail's pictures (decorative: `alt=""`, inside an `aria-hidden` element). */
const pictures = (thumbnail: HTMLElement) =>
  within(thumbnail).queryAllByRole("presentation", { hidden: true });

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
        {...rowsOf(rows)}
        cursorIndex={0}
        cursorAsked={0}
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

describe("row thumbnails (ADR-0034)", () => {
  it.each(["details", "compact"] as const)(
    "%s: show the placeholder until the picture loads, then only the picture",
    (variant) => {
      list(
        [
          row("a.jpg", {
            leading: thumbnailLeading({ src: "/r/a", placeholder: "data:image/png;base64,AA==" }),
          }),
        ],
        variant,
      );
      const thumbnail = screen.getByTestId("row-thumbnail");
      expect(screen.queryByTestId("file-type-icon")).toBeNull();
      const images = pictures(thumbnail);
      expect(images.map((image) => image.getAttribute("src"))).toEqual([
        "data:image/png;base64,AA==",
        "/r/a",
      ]);
      expect(thumbnail.dataset.state).toBe("loading");
      fireEvent.load(images[1] as HTMLElement);
      expect(thumbnail.dataset.state).toBe("loaded");
      expect(pictures(thumbnail).map((image) => image.getAttribute("src"))).toEqual(["/r/a"]);
    },
  );

  it("falls back to the type icon when the picture cannot be loaded, and rows without one keep it", () => {
    list([row("a.jpg", { leading: thumbnailLeading({ src: "/r/a" }) }), row("b.txt")], "details");
    expect(screen.getAllByTestId("file-type-icon")).toHaveLength(1);
    fireEvent.error(pictures(screen.getByTestId("row-thumbnail"))[0] as HTMLElement);
    expect(screen.queryByTestId("row-thumbnail")).toBeNull();
    expect(screen.getAllByTestId("file-type-icon")).toHaveLength(2);
  });
});
