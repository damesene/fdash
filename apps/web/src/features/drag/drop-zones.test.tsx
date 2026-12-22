// @vitest-environment happy-dom
import { entryRows, type PanelIndex, type Row } from "@fdash-app/web-core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { DragEnvironment } from "./drag-environment.ts";
import { DropZones } from "./drop-zones.ts";

afterEach(cleanup);

const rows = entryRows(
  ["docs", "a.txt"].map((name) => ({
    path: { rootId: "work", segments: ["src", name] },
    displayName: name,
    kind: name === "docs" ? "directory" : "file",
    mtimeMs: 0,
    isHidden: false,
  })),
);

/** A panel with a list of two option rows (as `FileList` draws them) and a tab header. */
function layout() {
  render(
    <>
      <section aria-label="Left">
        <h2>Header</h2>
        <div role="listbox" aria-label="Files">
          {[1, 2].map((position) => (
            <div key={position} role="option" tabIndex={-1} aria-posinset={position} aria-selected={false}>
              <span>{`row ${position}`}</span>
            </div>
          ))}
        </div>
      </section>
      <div role="tab" tabIndex={-1} aria-selected={false}>
        Tab
      </div>
    </>,
  );
  const zones = new DropZones();
  zones.panel(0, screen.getByRole("region", { name: "Left" }));
  zones.list(0, screen.getByRole("listbox"));
  zones.tab("t1", screen.getByRole("tab"));
  return {
    zones,
    options: screen.getAllByRole("option"),
    header: screen.getByRole("heading"),
    tab: screen.getByRole("tab"),
  };
}

const at = (element: Element | null): DragEnvironment => ({
  elementAt: () => element,
  watchKeys: () => () => undefined,
  watchFileDrags: () => () => undefined,
});

const rowsOf = (shown: readonly Row[]) => (panel: PanelIndex) => (panel === 0 ? shown : undefined);

describe("DropZones", () => {
  it("names the row under the pointer after the rows shown, with its index", () => {
    const { zones, options } = layout();
    expect(zones.targetAt(at(options[0] ?? null), rowsOf(rows), 0, 0)).toEqual({
      kind: "row",
      panel: 0,
      name: "docs",
      index: 0,
    });
    // The same place after a refresh that put `a.txt` first names `a.txt`.
    expect(zones.targetAt(at(options[0] ?? null), rowsOf([...rows].reverse()), 0, 0)).toMatchObject({
      name: "a.txt",
      index: 0,
    });
  });

  it("names the panel outside its rows or while its rows are unknown, the tab on a tab", () => {
    const { zones, options, header, tab } = layout();
    expect(zones.targetAt(at(header), rowsOf(rows), 0, 0)).toEqual({ kind: "panel", panel: 0 });
    expect(zones.targetAt(at(options[1] ?? null), () => undefined, 0, 0)).toEqual({
      kind: "panel",
      panel: 0,
    });
    expect(zones.targetAt(at(tab), rowsOf(rows), 0, 0)).toEqual({ kind: "tab", tabId: "t1" });
    expect(zones.targetAt(at(null), rowsOf(rows), 0, 0)).toBeNull();
  });
});
