// @vitest-environment happy-dom
import type { RowLeading } from "@fdash-app/ui-kit";
import type { FolderData, Row } from "@fdash-app/web-core";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { type ReactNode, useEffect, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import {
  type RowDecorations,
  RowDecorationsProvider,
  type RowDecoratorsProps,
} from "../features/panel/row-decorations-context.tsx";
import type { PanelView } from "../features/panel/use-panel-view.ts";
import { renderWithApp } from "../test-support/render.tsx";
import { PanelCount, TabList } from "./panel-parts.tsx";

afterEach(cleanup);

const COUNT = 20_000;
/** More rows than a list ever draws at once here (its 40 and those above and below them). */
const DRAWN_AT_MOST = 100;

const nameOf = (index: number) => `${String(index).padStart(5, "0")}.jpg`;
const ROWS = Array.from({ length: COUNT }, (_, index): Row => {
  const name = nameOf(index);
  return {
    name,
    displayName: name,
    kind: "file",
    size: 1,
    mtimeMs: 0,
    path: { rootId: "work", segments: [name] },
  } as Row;
});
/** Rows whose time was read, which only formatting does. */
const formatted = new Set<number>();
const COUNTED_ROWS = ROWS.map(
  (row, index): Row => ({
    ...row,
    get mtimeMs() {
      formatted.add(index);
      return 0;
    },
  }),
);
const VIEW: PanelView = {
  status: "ready",
  error: undefined,
  rows: COUNTED_ROWS,
  total: COUNT,
  fetching: false,
  narrowed: null,
};
const HERE = { rootId: "work", segments: [] };
const FOLDER: FolderData = {
  location: HERE,
  history: { back: [], forward: [] },
  selection: [],
  cursor: null,
  cursorAsked: 0,
  sort: { key: "name", dir: "asc" },
  viewMode: "details",
  showHidden: false,
  trail: HERE,
};
const nothing = () => undefined;

const picture =
  (name: string): RowLeading =>
  () => <span role="img" aria-label={name} />;

/** What the decorator of one test was asked and given, and how a test lets a picture arrive. */
class DecoratorLog {
  readonly asked: number[] = [];
  readonly blocks = new Set<readonly number[]>();
  arrive: (index: number) => void = nothing;
}

/** Decorates the rows whose picture arrived, as the thumbnails module does. */
function Decorator({ log, report, blocks }: RowDecoratorsProps & { readonly log: DecoratorLog }): ReactNode {
  const [arrived, setArrived] = useState<readonly number[]>([]);
  useEffect(() => {
    log.arrive = (index) => setArrived((current) => [...current, index]);
  }, [log]);
  useEffect(() => {
    log.blocks.add(blocks);
  }, [log, blocks]);
  useEffect(() => {
    report(0, (index) => {
      log.asked.push(index);
      return arrived.includes(index) ? picture(`Picture ${index}`) : undefined;
    });
  }, [arrived, log, report]);
  return null;
}

/** A list of a large folder with one decorator, which counts the rows it is asked for. */
function largeList() {
  const log = new DecoratorLog();
  const decorations: RowDecorations = (props) => <Decorator {...props} log={log} />;
  const list = (folder: FolderData) => (
    <RowDecorationsProvider decorations={decorations}>
      <TabList
        tabId="t"
        folder={folder}
        view={VIEW}
        roots={[]}
        formats={{ dateFormat: "iso", sizeFormat: "binary" }}
        active
        focusToken={0}
        variant="details"
        onRowClick={nothing}
        onRowOpen={nothing}
        onSort={nothing}
        onFocus={nothing}
        onPageSize={nothing}
        onDownloadCurrent={nothing}
      />
    </RowDecorationsProvider>
  );
  const { rerender } = renderWithApp(list(FOLDER));
  return {
    blocks: log.blocks,
    arrive: (index: number) => act(() => log.arrive(index)),
    select: (names: readonly string[]) => rerender(list({ ...FOLDER, selection: names })),
    /** How many rows were decorated while `change` was applied. */
    decoratedBy(change: () => void): number {
      log.asked.length = 0;
      change();
      return log.asked.length;
    },
  };
}

const option = (index: number) => screen.getByRole("option", { name: nameOf(index) });

describe("TabList in a large folder", () => {
  it("formats only the drawn rows", () => {
    formatted.clear();
    largeList();
    expect(formatted.size).toBeGreaterThan(0);
    expect(formatted.size).toBeLessThanOrEqual(DRAWN_AT_MOST);
  });

  it("decorates only the drawn rows when a decoration arrives", () => {
    const list = largeList();
    const decorated = list.decoratedBy(() => list.arrive(3));
    expect(screen.getByRole("img", { name: "Picture 3" })).toBeDefined();
    expect(option(3).getAttribute("aria-setsize")).toBe(String(COUNT));
    expect(decorated).toBeGreaterThan(0);
    expect(decorated).toBeLessThanOrEqual(DRAWN_AT_MOST);
  });

  it("decorates only the drawn rows when the selection changes, and marks the selected ones", () => {
    const list = largeList();
    const decorated = list.decoratedBy(() => list.select([nameOf(2), nameOf(COUNT - 1)]));
    expect(option(2).getAttribute("aria-selected")).toBe("true");
    expect(option(1).getAttribute("aria-selected")).toBe("false");
    expect(decorated).toBeLessThanOrEqual(DRAWN_AT_MOST);
  });

  it("decorates only the drawn rows while scrolling, and keeps the blocks in view while they are the same", () => {
    const list = largeList();
    const listbox = screen.getByRole("listbox");
    const scrollTo = (top: number) => fireEvent.scroll(listbox, { target: { scrollTop: top } });
    // Far down, then on row by row within the same blocks.
    expect(list.decoratedBy(() => scrollTo(100_000))).toBeLessThanOrEqual(2 * DRAWN_AT_MOST);
    const last = Number(screen.getAllByRole("option").at(-1)?.getAttribute("aria-posinset"));
    expect(last).toBeGreaterThan(1000);
    list.blocks.clear();
    const decorated = list.decoratedBy(() => {
      for (let step = 1; step <= 5; step += 1) scrollTo(100_000 + step * 30);
    });
    expect(decorated).toBeGreaterThan(0);
    expect(decorated).toBeLessThanOrEqual(2 * 5 * DRAWN_AT_MOST);
    expect(list.blocks.size).toBeLessThanOrEqual(2);
  });
});

it("counts a folder that loads for the eye only, so no part of it is read out", () => {
  const count = (total: number) => (
    <PanelCount
      folder={FOLDER}
      view={{ ...VIEW, status: "loading", rows: [], total }}
      formats={{ dateFormat: "iso", sizeFormat: "binary" }}
      label="Left panel"
      message={null}
    />
  );
  const { rerender } = renderWithApp(<section aria-label="Line">{count(0)}</section>, {});
  const status = screen.getByRole("status", { name: "Left panel" });
  expect(status.textContent).toBe("Loading…");
  for (const total of [409, 819]) {
    rerender(<section aria-label="Line">{count(total)}</section>);
    expect(status.textContent).toBe("Loading…");
    expect(screen.getByRole("region", { name: "Line" }).textContent).toContain(`Loading… ${total} items`);
  }
});
