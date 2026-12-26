// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { listMetrics } from "./density.ts";
import { RecordTable } from "./record-table.tsx";
import { UiRoot } from "./ui-root.tsx";

const { rowHeight } = listMetrics("fine", "compact");

// There is no layout here: every element is as high as ten rows.
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => 10 * rowHeight);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ignore = () => undefined;
const PLACES = { get: ignore, set: ignore };

function table(cursorAsked: number) {
  return (
    <UiRoot input="fine" density="compact" theme="system">
      <RecordTable
        label="Songs"
        columns={[{ id: "title", title: "Title", width: "usual", least: 5, away: undefined }]}
        rowCount={100}
        rowAt={(index) => ({
          id: `${index}`,
          cells: [{ text: `Song ${index}` }],
          heading: false,
          hasActions: false,
        })}
        parts={{ ticks: false, actions: false, pictures: undefined }}
        selectsRows={false}
        tall={false}
        cursor={{ index: 0, column: undefined, asked: cursorAsked }}
        sort={undefined}
        strings={{ tick: "Tick", collapse: "Collapse", expand: "Expand", actions: "Actions", was: String }}
        editor={undefined}
        place={{ id: "a", content: "a", places: PLACES }}
        focusToken={0}
        onSort={ignore}
        onKey={ignore}
        onPress={ignore}
        onCopy={ignore}
        onPaste={ignore}
        onOpen={ignore}
        onTick={ignore}
        onFold={ignore}
        onMenu={ignore}
        onVisibleRange={ignore}
      />
    </UiRoot>
  );
}

it("shows a cursor that is asked for again where it stays", () => {
  const { rerender } = render(table(0));
  const grid = screen.getByRole("grid", { name: "Songs" });
  fireEvent.scroll(grid, { target: { scrollTop: 40 * rowHeight } });
  rerender(table(0));
  expect(grid.scrollTop).toBe(40 * rowHeight);
  rerender(table(1));
  expect(grid.scrollTop).toBe(0);
});
