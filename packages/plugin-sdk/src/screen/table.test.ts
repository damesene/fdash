import type { ScreenRow } from "@fdash-app/contracts";
import { beforeEach, describe, expect, it } from "vitest";
import { type Rows, screen, ui } from "../screen.ts";
import { TestSession } from "../testing/test-session.ts";

interface Song {
  readonly key: number;
  title: string;
  year: number | undefined;
  isLocked?: boolean;
  isChosen?: boolean;
}

let songs: Song[];
let folded: boolean;
/** What the handlers of the author were called with. */
let heard: string[];

beforeEach(() => {
  songs = ["Alpha", "Beta", "Gamma", "Delta"].map((title, key) => ({ key, title, year: 2_000 + key }));
  folded = false;
  heard = [];
});

const grouped = (): Rows<Song> => ({
  groups: [
    { key: "new", title: "New", info: "2", rows: songs.slice(0, 2) },
    {
      key: "old",
      title: "Old",
      rows: songs.slice(2),
      collapsed: folded,
      onCollapse: (collapsed) => {
        folded = collapsed;
      },
      actions: [ui.button("Forget", () => void heard.push("forget old"))],
    },
  ],
});

async function opened(rows: () => Rows<Song>): Promise<TestSession> {
  const keysOf = (some: readonly Song[]) => some.map(({ key }) => key).join(" ");
  const test = new TestSession(
    screen(() => () => [
      ui.table("Songs", rows(), {
        rowKey: ({ key }) => key,
        selection: "rows",
        selected: ({ isLocked, isChosen }) => (isLocked ? undefined : isChosen === true),
        onSelect: (some, selected) => {
          heard.push(`${selected ? "select" : "leave"} ${keysOf(some)}`);
          for (const song of some) song.isChosen = selected;
        },
        onEdited: (some) => void heard.push(`edited ${keysOf(some)}`),
        columns: [
          {
            title: "Title",
            sort: true,
            value: ({ title }) => title,
            editable: ({ isLocked }) => isLocked !== true,
            onEdit: (song, typed) => {
              if (typed === "bad") throw new Error("Not this one");
              song.title = typed;
            },
          },
          {
            title: "Year",
            kind: "number",
            value: ({ year }) => year,
            onEdit: async (song, typed) => {
              await Promise.resolve();
              song.year = typed;
            },
          },
          { title: "Key", value: ({ key }) => key },
        ],
      }),
    ]),
    {},
    {},
  );
  await test.pass();
  return test;
}

/** The rows as the user interface has them now. */
function rowsOf(test: TestSession): readonly ScreenRow[] {
  let rows: ScreenRow[] = [];
  for (const { elements = [], rows: told = [] } of test.updates) {
    for (const element of elements) if (element.type === "table") rows = rows.slice(0, element.rowCount);
    for (const { from, rows: some } of told) rows.splice(from, some.length, ...some);
  }
  return rows;
}
const keys = (test: TestSession) => rowsOf(test).map(({ key }) => key);

it("takes what a handler returns by the way for nothing to wait for", async () => {
  const names = new Map<string, string>();
  const test = new TestSession(
    screen(() => () => [
      ui.table("Names", ["a"], {
        rowKey: (key) => key,
        columns: [
          {
            title: "Name",
            value: (key) => names.get(key) ?? "",
            onEdit: (key, typed) => names.set(key, typed) as unknown as undefined,
          },
        ],
      }),
    ]),
    {},
    {},
  );
  await test.pass();
  await test.say([{ type: "edit", id: "0", row: "a", column: "Name", value: "Ada" }]);
  expect(rowsOf(test)[0]).toMatchObject({ cells: ["Ada"] });
});

describe("groups of rows", () => {
  it("have a heading each, and folded ones no rows", async () => {
    const test = await opened(grouped);
    expect(keys(test)).toEqual(["group:new", "0", "1", "group:old", "2", "3"]);
    expect(rowsOf(test)[0]).toEqual({
      key: "group:new",
      cells: [{ text: "New", info: "2" }],
      heading: true,
      selected: false,
    });
    await test.say([{ type: "collapse", id: "0", row: "group:old", collapsed: true }]);
    expect(folded).toBe(true);
    expect(keys(test)).toEqual(["group:new", "0", "1", "group:old"]);
  });

  it("are sorted each by itself", async () => {
    const test = await opened(grouped);
    await test.say([{ type: "sort", id: "0", column: "Title", descending: true }]);
    expect(keys(test)).toEqual(["group:new", "1", "0", "group:old", "2", "3"]);
  });

  it("are selected by their heading, and say when only some of their rows are", async () => {
    const test = await opened(grouped);
    await test.say([{ type: "select", id: "0", row: "group:old", selected: true }]);
    expect(heard).toEqual(["select 2 3"]);
    await test.say([{ type: "select", id: "0", row: "3", selected: false }]);
    expect(rowsOf(test).map(({ selected }) => selected)).toEqual([false, false, false, "some", true, false]);
  });

  it("have buttons of their own", async () => {
    const test = await opened(grouped);
    await test.say([{ type: "press", id: "0", row: "group:old", action: "Forget" }]);
    expect(heard).toEqual(["forget old"]);
  });
});

describe("selected rows", () => {
  it("take the place of the ones before with `only`", async () => {
    const test = await opened(() => songs);
    await test.say([{ type: "select", id: "0", row: "0", to: "1", selected: true, only: true }]);
    await test.say([{ type: "select", id: "0", row: "1", to: "2", selected: true, only: true }]);
    expect(heard).toEqual(["select 0 1", "leave 0", "select 1 2"]);
  });

  it("are all without a row, except those that cannot be", async () => {
    const [first] = songs;
    if (first !== undefined) first.isLocked = true;
    const test = await opened(grouped);
    await test.say([{ type: "select", id: "0", selected: true }]);
    expect(heard).toEqual(["select 1 2 3"]);
  });

  it("of a folded group count in a range over it", async () => {
    folded = true;
    const test = await opened(grouped);
    await test.say([{ type: "select", id: "0", row: "1", to: "group:old", selected: true }]);
    expect(heard).toEqual(["select 1 2 3"]);
  });
});

describe("edited cells", () => {
  it("are told once after a paste, which passes over headings and what cannot be edited", async () => {
    const [, second] = songs;
    if (second !== undefined) second.isLocked = true;
    const test = await opened(grouped);
    expect(rowsOf(test)[2]?.cells[0]).toEqual({ text: "Beta", readOnly: true });
    const lines = [["A", "1"], ["B", "2"], ["C", "3", "x"], ["D"], ["too many"]];
    await test.say([{ type: "paste", id: "0", row: "0", columns: ["Title", "Year", "Key"], lines }]);
    expect(songs.map(({ title, year }) => [title, year])).toEqual([
      ["A", 1],
      ["Beta", 2],
      ["C", 3],
      ["D", 2_003],
    ]);
    expect(heard).toEqual(["edited 0 1 2 3"]);
  });

  it("that are refused say so each at its place", async () => {
    const test = await opened(() => songs);
    const lines = [["bad"], ["B"], ["C"]];
    await test.say([{ type: "paste", id: "0", row: "0", columns: ["Title"], lines }]);
    expect(rowsOf(test)[0]?.cells[0]).toEqual({ text: "Alpha", error: "Not this one", refused: true });
    await test.say([{ type: "paste", id: "0", row: "0", columns: ["Year"], lines: [["1"], ["x"]] }]);
    expect(rowsOf(test)[1]?.cells[1]).toMatchObject({ error: "Not a number" });
    expect(heard).toEqual(["edited 1 2", "edited 0"]);
  });

  it("get one value in every selected row", async () => {
    const test = await opened(grouped);
    await test.say([
      { type: "select", id: "0", row: "group:old", selected: true },
      { type: "paste", id: "0", row: "2", columns: ["Year"], lines: [["1999"]], everySelected: true },
    ]);
    expect(songs.map(({ year }) => year)).toEqual([2_000, 2_001, 1_999, 1_999]);
    expect(heard).toEqual(["select 2 3", "edited 2 3"]);
  });

  it("of one row are told as well", async () => {
    const test = await opened(() => songs);
    await test.say([{ type: "edit", id: "0", row: "1", column: "Title", value: "B" }]);
    await test.say([{ type: "edit", id: "0", row: "1", column: "Title", value: "bad" }]);
    expect(heard).toEqual(["edited 1"]);
  });
});
