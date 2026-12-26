// @vitest-environment happy-dom
import type { ScreenElement, ScreenMessage, ScreenRow } from "@fdash-app/contracts";
import {
  type InputMode,
  OpenScreens,
  type ScreenClient,
  type ScreenOption,
  ScreenSession,
  type ScreenView,
} from "@fdash-app/web-core";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScreensProvider } from "../../features/screens/screens-context.ts";
import { renderWithApp } from "../../test-support/render.tsx";
import { ScreenBoundary } from "./screen-boundary.tsx";
import { ScreenDrawing } from "./screen-drawing.tsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SCREEN = { id: "books", pluginId: "shelf", pluginName: "Shelf", pluginVersion: "1" } as ScreenOption;
const field = (id: string, value = ""): ScreenElement => ({ type: "textField", id, label: id, value });
const root = (...children: string[]): ScreenElement => ({ type: "screen", id: "root", children });

function Drawn(props: {
  readonly client: ScreenClient;
  readonly subscribe: (draw: () => void) => () => void;
  readonly view: () => ScreenView;
}) {
  const view = useSyncExternalStore(props.subscribe, props.view);
  return (
    <ScreenBoundary client={props.client}>
      <ScreenDrawing tabId="1" screen={SCREEN} client={props.client} view={view} width={60} />
    </ScreenBoundary>
  );
}

/** Draws the screen of a session whose plugin is the test. */
function show(...elements: ScreenElement[]) {
  return showOn("fine", ...elements);
}

function showOn(input: InputMode, ...elements: ScreenElement[]) {
  const said: ScreenMessage[] = [];
  const drawn = new Set<() => void>();
  const session = new ScreenSession(
    (message) => said.push({ ...message, n: said.length + 1 }),
    () => {
      for (const draw of drawn) draw();
    },
  );
  const notDrawn = vi.fn<(problem: string) => void>();
  const client = { session, typing: session, notDrawn } as unknown as ScreenClient;
  let version = 0;
  const update = (next: readonly ScreenElement[], rows: readonly ScreenRow[] = []) => {
    version += 1;
    session.update({
      version,
      answers: said.length,
      ...(version === 1 ? { whole: true } : {}),
      elements: [...next],
      ...(rows.length === 0 ? {} : { rows: [{ table: "songs", from: 0, rows: [...rows] }] }),
    });
  };
  update(elements);
  const context = {
    screenOf: () => SCREEN,
    open: new OpenScreens(() => client),
    input,
    splits: { shares: {}, onMoved: () => undefined },
  };
  const subscribe = (draw: () => void) => {
    drawn.add(draw);
    return () => drawn.delete(draw);
  };
  renderWithApp(
    <ScreensProvider value={context}>
      <Drawn client={client} subscribe={subscribe} view={() => session.view} />
    </ScreensProvider>,
  );
  return {
    said,
    session,
    notDrawn,
    update: (next: readonly ScreenElement[], rows?: readonly ScreenRow[]) => act(() => update(next, rows)),
  };
}

const DIALOG: ScreenElement = { type: "dialog", id: "sure", title: "Sign in again", children: ["yes"] };
const YES: ScreenElement = { type: "button", id: "yes", label: "Yes", style: "primary" };

const SONGS: ScreenElement = {
  type: "table",
  id: "songs",
  label: "Songs",
  columns: [{ key: "t", title: "Title" }],
  rowCount: 2,
  followsCursor: true,
};
const SONG_ROWS: readonly ScreenRow[] = ["a", "b"].map((key) => ({ key, cells: [key] }));
/** The details of a song, with its title to type in. */
const details = (key: string, value: string): ScreenElement[] => [
  { type: "textField", id: `split.details${key}.0`, label: "Title", value },
  {
    type: "split",
    id: "split",
    main: ["songs"],
    details: { open: true, record: key, title: key, children: [`split.details${key}.0`] },
  },
];

describe("a described screen", () => {
  it("leaves the focus in a field when another one appears before it", () => {
    const { update } = show(field("Title"), root("Title"));
    const title = screen.getByRole("textbox", { name: "Title" });
    title.focus();
    update([field("Artist"), root("Artist", "Title")]);
    expect(screen.getByRole("textbox", { name: "Artist" })).toBeDefined();
    expect(title.ownerDocument.activeElement).toBe(title);
  });

  it("keeps the focus in a field of the details, with the letters typed before the next record was there", () => {
    const { said, session, update } = show(SONGS, ...details("a", "First"), root("split"));
    update([], SONG_ROWS);
    const title = screen.getByRole<HTMLInputElement>("textbox", { name: "Title" });
    act(() => session.cursorTo("songs", 1));
    title.focus();
    title.setSelectionRange(1, 1);
    title.dispatchEvent(new InputEvent("beforeinput", { bubbles: true }));
    fireEvent.input(title, { target: { value: "F-irst", selectionStart: 2, selectionEnd: 2 } });
    expect(title.value).toBe("F-irst");
    update(details("b", "Second"));
    expect(screen.getByRole("textbox", { name: "Title" })).toBe(title);
    expect(title.ownerDocument.activeElement).toBe(title);
    expect([title.value, title.selectionStart]).toEqual(["S-econd", 2]);
    expect(said.at(-1)).toMatchObject({ type: "change", id: "split.detailsb.0", value: "S-econd" });
  });

  it("leaves what an undo brought back in the field of the next record", () => {
    const { session, update } = show(SONGS, ...details("a", "First"), root("split"));
    update([], SONG_ROWS);
    const title = screen.getByRole<HTMLInputElement>("textbox", { name: "Title" });
    const type = (from: number, value: string, selectionStart: number, selectionEnd: number) => {
      title.setSelectionRange(from, title.value.length);
      title.dispatchEvent(new InputEvent("beforeinput", { bubbles: true }));
      fireEvent.input(title, { target: { value, selectionStart, selectionEnd } });
    };
    act(() => session.cursorTo("songs", 1));
    title.focus();
    type(0, "", 0, 0);
    // The browser chooses all that comes back.
    type(0, "First", 0, 5);
    expect(title.value).toBe("First");
    update(details("b", "Second"));
    expect(title.value).toBe("First");
  });

  it("says whose dialog it is, and closes it although the plugin keeps it", async () => {
    const { said, update } = show(DIALOG, YES, root("sure"));
    const dialog = screen.getByRole("dialog", { name: "Sign in again" });
    expect(dialog.textContent).toContain("From the plugin Shelf");
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(said).toMatchObject([{ type: "dismiss", id: "sure" }]);
    update([{ ...DIALOG, title: "Really?" }]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not put the focus on the main button of a dialog that came by itself", () => {
    const { update } = show(root());
    update([DIALOG, YES, root("sure")]);
    const button = screen.getByRole("button", { name: "Yes" });
    expect(button.ownerDocument.activeElement).not.toBe(button);
  });

  it("tells what fdash could not store until the user has read it", async () => {
    const { session } = show(root());
    act(() => session.tell({ kind: "notStored", label: "Title", text: "Aliens" }));
    expect(screen.getByRole("alert").textContent).toContain("This was not stored in “Title”: Aliens");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it.each([
    { input: "fine" as const, said: [{ type: "select", row: "b", only: true }] },
    { input: "coarse" as const, said: [] },
  ])("begins a new selection with a click, but not with a tap ($input)", ({ input, said }) => {
    const table: ScreenElement = {
      type: "table",
      id: "songs",
      label: "Songs",
      columns: [{ key: "t", title: "Title" }],
      rowCount: 2,
      selection: "rows",
    };
    const drawn = showOn(input, table, root("songs"));
    const row = (key: string, selected: boolean) => ({ key, cells: [key], selected });
    drawn.update([], [row("a", true), row("b", false)]);
    fireEvent.click(screen.getByRole("gridcell", { name: "b" }));
    expect(drawn.said.filter(({ type }) => type === "select")).toMatchObject(said);
  });

  it("shows the cursor of a table that was scrolled away when a key asks for it", () => {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
    const keys = Array.from({ length: 90 }, (_, index) => `song ${index}`);
    const table: ScreenElement = {
      type: "table",
      id: "songs",
      label: "Songs",
      columns: [{ key: "t", title: "Title", editable: true }],
      rowCount: keys.length,
    };
    const { update } = show(table, root("songs"));
    update(
      [],
      keys.map((key) => ({ key, cells: [key] })),
    );
    const grid = screen.getByRole("grid", { name: "Songs" });
    for (const key of ["Home", "F2"]) {
      fireEvent.scroll(grid, { target: { scrollTop: 1000 } });
      expect(grid.scrollTop).toBe(1000);
      fireEvent.keyDown(grid, { key });
      expect(grid.scrollTop).toBe(0);
    }
  });

  it("says below a table what is wrong with the cell under the cursor", () => {
    const table: ScreenElement = {
      type: "table",
      id: "songs",
      label: "Songs",
      columns: [{ key: "t", title: "Title", editable: true }],
      rowCount: 1,
    };
    const { update } = show(table, root("songs"));
    const problem = screen.getByRole("status", { name: "Problem of the row" });
    expect(problem.textContent).toBe("");
    update([], [{ key: "a", cells: [{ text: "bad", error: "Not this one." }] }]);
    expect(problem.textContent).toBe("Title: Not this one.");
  });

  it("ends alone when it cannot be drawn", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken = { type: "facts", id: "facts" } as unknown as ScreenElement;
    const { notDrawn } = show(broken, root("facts"));
    expect(notDrawn).toHaveBeenCalledOnce();
    quiet.mockRestore();
  });
});
