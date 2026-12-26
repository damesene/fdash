// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RecordTableRow } from "./record-row.tsx";
import type { RecordColumn } from "./record-types.ts";

afterEach(cleanup);

const column = (id: string, more: Partial<RecordColumn> = {}): RecordColumn => ({
  ...{ id, title: id, width: "usual", least: 5, away: undefined },
  ...more,
});
const ignore = () => undefined;

/** A row with a number, a title and, on the second line under the title, a file. */
function show(edited?: string) {
  render(
    <RecordTableRow
      id="row"
      row={{
        id: "a",
        cells: [{ text: "1" }, { text: "Morning" }, { text: "track01.mp3" }],
        heading: false,
        hasActions: false,
      }}
      index={0}
      top={0}
      columns={[column("Number", { numeric: true }), column("Title"), column("File", { away: "below" })]}
      belowFrom={1}
      parts={{ ticks: false, actions: false, pictures: undefined }}
      isTree={false}
      cursor="active"
      cursorColumn="Title"
      strings={{ tick: "Tick", collapse: "Collapse", expand: "Expand", actions: "Actions", was: String }}
      editor={edited === undefined ? undefined : { column: edited, field: <input aria-label={edited} /> }}
      onPress={ignore}
      onOpen={ignore}
      onTick={ignore}
      onFold={ignore}
      onMenu={ignore}
    />,
  );
}

describe("the second line of a row", () => {
  it("stands under the title", () => {
    show();
    expect(screen.queryByRole("gridcell", { name: "track01.mp3" })).not.toBeNull();
  });

  it("gives way to the field over the cell it stands in", () => {
    show("Title");
    expect(screen.getByRole("textbox", { name: "Title" })).toBeDefined();
    expect(screen.queryByRole("gridcell", { name: "track01.mp3" })).toBeNull();
  });

  it("stays while a cell beside it is edited", () => {
    show("Number");
    expect(screen.queryByRole("gridcell", { name: "track01.mp3" })).not.toBeNull();
  });
});
