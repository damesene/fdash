import { readdirSync, readFileSync } from "node:fs";
import { type ScreenMessage, type ScreenUpdate, ScreenUpdateSchema } from "@fdash-app/contracts";
import {
  afterEdit,
  arranged,
  buttonOfEnter,
  buttonOfShortcut,
  cellKey,
  type DraftValue,
  detailsBorder,
  fitting,
  footerParts,
  isCovered,
  type MouseSelection,
  numberedCards,
  pastedCells,
  rowClick,
  type ScreenCellPlace,
  ScreenSession,
  type ScreenShortcut,
  shortcutOf,
  type TablePress,
  type TableShape,
  tableStep,
  type UserAction,
} from "@fdash-app/web-core";
import { describe, expect, test } from "vitest";

/** Sessions every user interface has to pass, whatever language it is written in (docs/architecture/described-screens.md). */
interface Step {
  readonly what: string;
  readonly update?: ScreenUpdate;
  readonly user?:
    | { readonly do: "change"; readonly id: string; readonly value: DraftValue }
    | { readonly do: "edit"; readonly cell: ScreenCellPlace; readonly value: string }
    | { readonly do: "act"; readonly action: UserAction }
    | { readonly do: "cursorTo"; readonly table: string; readonly at: number }
    | { readonly do: "showRows"; readonly table: string; readonly first: number; readonly end: number };
  /** The messages it leads to. */
  readonly says?: readonly ScreenMessage[];
  /** The values that stand in fields. */
  readonly shows?: Readonly<Record<string, DraftValue>>;
  readonly problems?: Readonly<Record<string, unknown>>;
  readonly cells?: readonly (readonly [ScreenCellPlace, string])[];
  readonly cursor?: Readonly<Record<string, unknown>>;
  /** The first known row of a table and the one after the last. */
  readonly known?: Readonly<Record<string, readonly [number, number]>>;
  readonly arranged?: unknown;
  readonly enter?: Readonly<Record<string, string | null>>;
  /** By the width of the tab in rem. */
  readonly covered?: Readonly<Record<string, boolean>>;
  readonly footer?: Readonly<Record<string, { id: string; texts: string[]; buttons: string[] }>>;
  /** The cards that digits choose from. */
  readonly numbered?: string | null;
  readonly shortcuts?: Readonly<Partial<Record<ScreenShortcut, string | null>>>;
}

const FOLDER = new URL("../../../packages/contracts/screens/user-interface/", import.meta.url);

describe.each(readdirSync(FOLDER))("%s", (file) => {
  const { steps } = JSON.parse(readFileSync(new URL(file, FOLDER), "utf8")) as { steps: Step[] };
  test("goes as written", () => {
    let said: ScreenMessage[] = [];
    let n = 0;
    const session = new ScreenSession(
      (message) => {
        n += 1;
        said.push({ ...message, n });
        return n;
      },
      () => undefined,
    );
    for (const step of steps) {
      said = [];
      if (step.update !== undefined) session.update(ScreenUpdateSchema.parse(step.update));
      if (step.user !== undefined) act(session, step.user);
      check(step, session, said);
    }
  });
});

function act(session: ScreenSession, user: NonNullable<Step["user"]>): void {
  if (user.do === "change") session.change(user.id, user.value);
  else if (user.do === "edit") session.edit(user.cell, user.value);
  else if (user.do === "act") session.act(user.action);
  else if (user.do === "cursorTo") session.cursorTo(user.table, user.at);
  else session.showRows(user.table, user.first, user.end);
}

function check(step: Step, { view }: ScreenSession, said: readonly ScreenMessage[]): void {
  const { what } = step;
  const { screen, drafts, tables } = view;
  if (step.says !== undefined) expect(said, what).toEqual(step.says);
  for (const [id, value] of Object.entries(step.shows ?? {})) {
    const element = screen.elements.get(id);
    const own = element !== undefined && "value" in element ? element.value : undefined;
    expect(drafts.get(id)?.value ?? own, what).toBe(value);
  }
  if (step.problems !== undefined) {
    const problems = [...drafts].flatMap(([id, { problem }]) =>
      problem === undefined ? [] : [[id, problem]],
    );
    expect(Object.fromEntries(problems), what).toEqual(step.problems);
  }
  if (step.cells !== undefined) {
    const expected = step.cells.map(([cell, text]) => [cellKey(cell), text]);
    expect(
      [...drafts].map(([key, { value }]) => [key, value]),
      what,
    ).toEqual(expected);
  }
  for (const [id, cursor] of Object.entries(step.cursor ?? {}))
    expect(tables.get(id)?.cursor, what).toEqual(cursor);
  for (const [id, [from, end]] of Object.entries(step.known ?? {})) {
    const places = [...(screen.rows.get(id)?.keys() ?? [])].sort((a, b) => a - b);
    expect([places.length, places[0], (places.at(-1) ?? 0) + 1], what).toEqual([end - from, from, end]);
  }
  if (step.arranged !== undefined) expect(arranged(screen), what).toEqual(step.arranged);
  for (const [id, button] of Object.entries(step.enter ?? {}))
    expect(buttonOfEnter(screen, id) ?? null, what).toBe(button);
  for (const [width, covered] of Object.entries(step.covered ?? {}))
    expect(isCovered(screen, Number(width)), what).toBe(covered);
  for (const [width, { id, ...parts }] of Object.entries(step.footer ?? {}))
    expect(footerParts(screen, id, Number(width)), what).toMatchObject(parts);
  if (step.numbered !== undefined) expect(numberedCards(screen) ?? null, what).toBe(step.numbered);
  for (const [shortcut, button] of Object.entries(step.shortcuts ?? {}))
    expect(buttonOfShortcut(screen, shortcut as ScreenShortcut) ?? null, what).toBe(button);
}

/** Decisions that need no session: a question and its answer (docs/architecture/described-screens.md). */
const decisions = <T>(file: string): T =>
  JSON.parse(
    readFileSync(new URL(`../../../packages/contracts/screens/decisions/${file}`, import.meta.url), "utf8"),
  ) as T;

describe("what keys and clicks do", () => {
  const keys = decisions<{
    base: TableShape;
    cases: { what: string; press: TablePress; shape?: Partial<TableShape>; step: unknown }[];
  }>("table-keys.json");
  test.each(keys.cases)("$what", ({ press, shape, step }) => {
    const whole = { ...keys.base, ...shape };
    expect(tableStep(press, { ...whole, row: whole.row ?? undefined }) ?? null).toEqual(step);
  });

  test("where the cursor stands after an edit", () => {
    type Place = [number, number];
    const { rowCount, columns, cases } = decisions<
      Pick<TableShape, "rowCount" | "columns"> & {
        cases: { how: Parameters<typeof afterEdit>[0]; from: Place; to: Place }[];
      }
    >("after-edit.json");
    for (const { how, from, to } of cases) {
      const shape = {
        rowCount,
        columns,
        pageRows: 1,
        row: undefined,
        selectsRows: false,
        hasSelected: false,
      };
      const place = afterEdit(how, { ...shape, cursor: { at: from[0], column: from[1] } });
      expect([place.at, place.column], `${how} from ${from}`).toEqual(to);
    }
  });

  test("a click on a row", () => {
    const { cases } = decisions<{
      cases: { mouse: MouseSelection; keys: { ctrl: boolean; shift: boolean }; click: string }[];
    }>("clicks.json");
    for (const { mouse, keys: held, click } of cases) expect(rowClick(mouse, held)).toBe(click);
  });

  test("shortcuts of a screen", () => {
    const { cases } = decisions<{ cases: { press: TablePress; typing: boolean; shortcut: string | null }[] }>(
      "shortcuts.json",
    );
    for (const { press, typing, shortcut } of cases)
      expect(shortcutOf(press, typing) ?? null, JSON.stringify(press)).toBe(shortcut);
  });
});

test("what is pasted", () => {
  const { cases } = decisions<{
    cases: { what: string; text: string; column: number; selected?: boolean; paste: object | null }[];
  }>("pasted.json");
  const columns = ["a", "b", "c"].map((key) => ({ key }));
  for (const { what, text, column, selected = false, paste } of cases)
    expect(pastedCells(text, { key: "r", cells: [], selected }, columns, column) ?? null, what).toEqual(
      paste && { type: "paste", row: "r", ...paste },
    );
});

test("which buttons stand in a bar", () => {
  const { gap, menu, cases } = decisions<{
    gap: number;
    menu: number;
    cases: { what: string; widths: number[]; room: number; always: number[]; shown: number[] }[];
  }>("fitting.json");
  for (const { what, widths, room, always, shown } of cases)
    expect([...fitting(widths, { room, gap, menu, always: new Set(always) })], what).toEqual(shown);
});

test("where the border to the details stands", () => {
  const { cases } = decisions<{
    cases: {
      what: string;
      width: number;
      share?: "less" | "more";
      moved?: number;
      ratio: number;
      min: number;
      max: number;
    }[];
  }>("border.json");
  const rounded = (percent: number) => Math.round(percent * 10) / 10;
  for (const { what, width, share, moved, ...expected } of cases) {
    const { ratio, min, max } = detailsBorder(width, share, moved);
    expect({ ratio: rounded(ratio), min: rounded(min), max: rounded(max) }, what).toEqual(expected);
  }
});
