import {
  type CarriedScreen,
  CarriedScreenSchema,
  type ScreenMessage,
  type ScreenUpdate,
} from "@fdash-app/contracts";
import { type ScreenDefinition, screen, ui } from "@fdash-app/plugin-sdk/screen";
import { ScreenSession } from "@fdash-app/web-core";
import * as fc from "fast-check";
import { expect, it } from "vitest";
import { TestSession } from "../../../packages/plugin-sdk/src/testing/test-session.ts";
import { leftOf } from "../../../packages/web-core/src/screens/carried.ts";

interface Song {
  readonly id: string;
  name: string;
  year: number | undefined;
}

/** What the plugin does by itself. */
type ByItself = "delete" | "reverse" | "jump" | "rename";

/** Buttons: one does nothing to the records, the others lead to another one without a word. */
const PRESSES = ["count", "delete", "jump"] as const;

/** Songs in a table that is worked in like a spreadsheet, with details that show the selected ones or the one under the cursor. */
function library(stored: (songs: readonly Song[], text: string) => void) {
  let songs: Song[] = ["a", "b", "c", "d"].map((id) => ({ id, name: `${id}:old`, year: undefined }));
  let current = "a";
  const selected = new Set<string>();
  const deleted = new Set<string>();
  let isSlow = false;
  let redraw: () => void = () => undefined;
  const shown = () => songs.filter(({ id }) => (selected.size > 0 ? selected.has(id) : id === current));
  const store = async (typed: string) => {
    const chosen = shown();
    if (isSlow) await Promise.resolve();
    for (const song of chosen) song.name = typed;
    stored(chosen, typed);
  };
  const definition: ScreenDefinition = screen((context) => {
    redraw = context.redraw;
    return () => [
      ui.split(
        [
          ui.table("Songs", songs, {
            rowKey: ({ id }) => id,
            cursor: current,
            onCursor: ({ id }) => {
              current = id;
            },
            selected: ({ id }) => selected.has(id),
            onSelect: (rows, isSelected) => {
              for (const { id } of rows) isSelected ? selected.add(id) : selected.delete(id);
            },
            columns: [
              {
                title: "Name",
                value: ({ name }) => name,
                onEdit: (song, typed) => {
                  song.name = typed;
                  stored([song], typed);
                },
              },
            ],
          }),
        ],
        shown().length > 0 && {
          key: shown().map(({ id }) => id),
          title: "Details",
          onClose: () => undefined,
          parts: [
            ui.textField("Name", shown()[0]?.name ?? "", store),
            ui.numberField("Year", shown()[0]?.year, (typed) => {
              for (const song of shown()) song.year = typed;
              if (typed !== undefined) stored(shown(), String(typed));
            }),
          ],
        },
      ),
      ...PRESSES.map((what) => ui.button(what, () => (what === "count" ? undefined : byItself(what)))),
    ];
  });
  const byItself = (what: ByItself) => {
    if (what === "delete") {
      songs = songs.filter(({ id }) => id !== current);
      deleted.add(current);
      selected.delete(current);
    } else if (what === "reverse") songs = [...songs].reverse();
    else if (what === "jump") {
      current = songs.at(-1)?.id ?? "";
    } else for (const song of songs) song.name = `${song.id}:new`;
    isSlow = !isSlow;
    redraw();
  };
  return { definition, byItself, deleted };
}

type Step =
  /** One letter, at the end or over the whole text. */
  | { readonly do: "letter"; readonly isOver: boolean }
  | { readonly do: "undo" }
  | { readonly do: "year"; readonly isWrong: boolean }
  | { readonly do: "cell"; readonly at: number }
  | { readonly do: "cursor"; readonly at: number }
  | { readonly do: "select"; readonly at: number }
  | { readonly do: "press"; readonly what: (typeof PRESSES)[number] }
  | { readonly do: "plugin"; readonly what: ByItself }
  | { readonly do: "toPlugin" | "toUser"; readonly count: number }
  /** To a window of its own or back, or it was not taken there and goes on here. */
  | { readonly do: "move" };

const at = fc.nat(3);
const steps: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 8,
    arbitrary: fc.record({
      do: fc.constant("letter" as const),
      isOver: fc.oneof({ weight: 4, arbitrary: fc.constant(false) }, fc.constant(true)),
    }),
  },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("undo" as const) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("year" as const), isWrong: fc.boolean() }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant("cursor" as const), at }) },
  fc.record({ do: fc.constant("cell" as const), at }),
  fc.record({ do: fc.constant("move" as const) }),
  fc.record({ do: fc.constant("select" as const), at }),
  fc.record({ do: fc.constant("press" as const), what: fc.constantFrom(...PRESSES) }),
  fc.record({
    do: fc.constant("plugin" as const),
    what: fc.constantFrom<ByItself>("delete", "reverse", "jump", "rename"),
  }),
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constantFrom("toPlugin" as const, "toUser" as const),
      count: fc.integer({ min: 1, max: 3 }),
    }),
  },
);

/** Something that was typed, with whom the user typed it for. */
interface Typed {
  readonly text: string;
  readonly selected: readonly string[];
  readonly cursor: string;
  /** The records that the details showed then. */
  readonly shown: string;
  readonly place: string;
  /** It took the place of all that stood there. */
  readonly isOver: boolean;
  isUndone?: true;
}

/** The field "Name" as a browser and `useTypedAt` keep it: with the texts that an undo brings back, until a program changes it. */
class NameField {
  #id = "";
  #text = "";
  #before: string[] = [];
  /** The text of the record where something typed before it came along. */
  #own: string | undefined;

  get text(): string {
    return this.#text;
  }

  drawn(id: string, text: string, own: string, isAlong: boolean): void {
    if (id !== this.#id) this.#own = isAlong ? own : undefined;
    if ((id !== this.#id && !isAlong) || text !== this.#text) this.#before = [];
    this.#id = id;
    this.#text = text;
  }

  typed(text: string): void {
    this.#before.push(this.#text);
    this.#text = text;
  }

  undo(): string | undefined {
    const text = this.#before.pop();
    if (text === undefined) return undefined;
    if (text === this.#own) this.#before = [];
    this.#text = text;
    return text;
  }
}

/** The screen on one side, the user interface on the other, and both ways take as long as the test says. */
class Both {
  readonly stored: { readonly ids: readonly string[]; readonly text: string }[] = [];
  /** Every text that a user could have read as lost. */
  readonly told: string[] = [];
  readonly typed: Typed[] = [];
  readonly #library = library((songs, text) => this.stored.push({ ids: songs.map(({ id }) => id), text }));
  readonly #plugin = new TestSession(this.#library.definition, {}, {});
  #user: ScreenSession;
  #name = new NameField();
  /** What the user has selected, also while it is not drawn yet. */
  readonly #selected = new Set<string>();
  /**
   * What led the user last: a row, also one that came under the cursor by itself, or a press, which names no record. After a press on
   * the way to a row nobody knows for whom the user types.
   */
  #ledBy: "row" | "press" | "both" = "row";
  /** The last message that may lead to another record, and the last one answered. */
  #steppedAt = 0;
  #answers = 0;
  #toPlugin: ScreenMessage[] = [];
  #heard = 0;
  #n = 0;

  constructor() {
    this.#user = this.#opened();
  }

  #opened(carried?: CarriedScreen): ScreenSession {
    return new ScreenSession(
      (message) => {
        this.#n += 1;
        this.#toPlugin.push({ ...message, n: this.#n });
        if (["cursor", "select", "press"].includes(message.type)) this.#steppedAt = this.#n;
        return this.#n;
      },
      () => undefined,
      carried,
    );
  }

  /** The tab goes to another window once the plugin has answered everything. The field there has nothing to undo. */
  async #move(): Promise<void> {
    await this.settle();
    // As JSON, which is how it goes from one window to the other.
    const carried = CarriedScreenSchema.parse(JSON.parse(JSON.stringify(this.#user.carried("s", this.#n))));
    this.#user = this.#opened(carried);
    this.#user.goOnFrom(leftOf(carried));
    this.#name = new NameField();
    this.#user.repeat();
    // Nobody types before it is drawn.
    await this.settle();
  }

  async settle(): Promise<void> {
    for (let turn = 0; turn < 100 && (turn < 6 || !this.#user.isSettled); turn += 1) {
      await this.#say(this.#toPlugin.length);
      this.#draw(this.#plugin.updates.length);
    }
    expect(this.#user.isSettled).toBe(true);
  }

  async #say(count: number): Promise<void> {
    this.#plugin.session.receive(this.#toPlugin.splice(0, count));
    await this.#plugin.pass(40);
  }

  #draw(count: number): void {
    const updates: readonly ScreenUpdate[] = this.#plugin.updates.slice(this.#heard, this.#heard + count);
    this.#heard += updates.length;
    for (const update of updates) {
      const before = this.#under;
      expect(this.#user.update(update).ok).toBe(true);
      this.#answers = update.answers;
      // Where the plugin puts the cursor itself, nothing led the user.
      const [table] = [...this.#user.view.screen.elements.values()].filter((one) => one.type === "table");
      if (this.#under !== before && this.#under !== table?.cursor?.row) this.#ledBy = "row";
      this.told.push(JSON.stringify([update.elements, update.rows, this.#user.view.notices]));
      this.#drawName();
    }
  }

  #field(label: string) {
    const { elements } = this.#user.view.screen;
    const field = [...elements.values()].find((one) => one.type === "textField" && one.label === label);
    return field?.type === "textField" ? field : undefined;
  }

  #drawName(): void {
    const field = this.#field("Name");
    const draft = this.#user.view.drafts.get(field?.id ?? "");
    const text = String(draft?.value ?? field?.value ?? "");
    this.#name.drawn(field?.id ?? "", text, field?.value ?? "", draft?.caret !== undefined);
  }

  #undo(): void {
    const field = this.#field("Name");
    const { length } = this.#name.text;
    const text = field === undefined ? undefined : this.#name.undo();
    if (field === undefined || text === undefined) return;
    for (const one of this.typed) if (one.place === "Name" && !text.includes(one.text)) one.isUndone = true;
    this.#user.change(field.id, text, { from: length, caret: text.length, isUndo: true });
    this.#drawName();
  }

  /** The row under the cursor. */
  get #under(): string {
    const [under = ""] = [...this.#user.view.tables.values()].map((one) => one.cursor.row);
    return under;
  }

  /** What stands in fields as the user typed it. */
  get standing(): string {
    return [...this.#user.view.drafts.values()].map(({ value }) => String(value)).join("\n");
  }

  /** What the field "Name" shows. */
  get name(): string {
    return this.#name.text;
  }

  async take(step: Step, number: number): Promise<void> {
    const { view } = this.#user;
    const [table] = [...view.screen.elements.values()].filter((one) => one.type === "table");
    if (table === undefined) return;
    if (step.do === "move") await this.#move();
    else if (step.do === "toPlugin") await this.#say(step.count);
    else if (step.do === "toUser") this.#draw(step.count);
    else if (step.do === "plugin") {
      this.#library.byItself(step.what);
      await this.#plugin.pass(40);
    } else if (step.do === "cursor") {
      const before = this.#under;
      this.#user.cursorTo(table.id, step.at);
      if (this.#under !== before) this.#ledBy = "row";
    } else if (step.do === "press") {
      const button = [...view.screen.elements.values()].find(
        (one) => one.type === "button" && one.label === step.what,
      );
      if (button === undefined) return;
      const isOnTheWay = this.#user.isAhead || this.#steppedAt > this.#answers;
      this.#ledBy = isOnTheWay && this.#ledBy !== "press" ? "both" : "press";
      this.#user.act({ type: "press", id: button.id });
    }
    // Each letter is one that stands nowhere else.
    else if (step.do === "letter") this.#type("Name", (old) => (step.isOver ? "" : old), letter(number));
    else if (step.do === "undo") this.#undo();
    else if (step.do === "year") this.#type("Year", () => "", `${step.isWrong ? "x" : ""}${1_000 + number}`);
    else if (step.do === "select" || step.do === "cell") {
      const row = view.screen.rows.get(table.id)?.get(step.at);
      if (row === undefined) return;
      if (step.do === "select") {
        const selected = row.selected !== true;
        if (selected) this.#selected.add(row.key);
        else this.#selected.delete(row.key);
        this.#ledBy = "row";
        this.#user.act({ type: "select", id: table.id, row: row.key, selected });
      } else {
        const text = letter(number);
        this.typed.push({
          selected: [row.key],
          cursor: row.key,
          shown: "",
          place: `cell ${row.key}`,
          text,
          isOver: true,
        });
        this.#user.edit({ table: table.id, row: row.key, column: table.columns[0]?.key ?? "" }, text);
      }
    }
  }

  /** Types at the end of what the user leaves of the text. */
  #type(label: string, leave: (old: string) => string, text: string): void {
    const { elements } = this.#user.view.screen;
    const field = this.#field(label);
    if (field === undefined) return;
    const standing = () => String(this.#user.view.drafts.get(field.id)?.value ?? field.value);
    const old = standing();
    const left = leave(old);
    const value = left + text;
    if (label === "Name") this.#name.typed(value);
    this.#user.change(field.id, value, { from: left === old ? old.length : 0, caret: value.length });
    this.#drawName();
    // Whatever is on its way, no letter is refused.
    expect(standing()).toBe(value);
    // What waits for nothing is for the record that shows, and so is what is typed after a press: that names no other one.
    const [split] = [...elements.values()].filter((one) => one.type === "split");
    const [shownOne = this.#under] = JSON.parse(split?.details?.record ?? "[]") as string[];
    const cursor = this.#user.isAhead && this.#ledBy === "row" ? this.#under : shownOne;
    const shown = split?.details?.record ?? "";
    const isForNobody = this.#user.isAhead && this.#ledBy === "both";
    this.typed.push({
      selected: isForNobody ? [] : [...this.#selected],
      cursor: isForNobody ? "nobody" : cursor,
      shown,
      place: label,
      text,
      isOver: left === "",
    });
  }

  /** Whether the one may have taken the place of the other: they were typed for the same rows. */
  isSame(one: Typed, other: Typed): boolean {
    const whom = ({ selected, cursor }: Typed) =>
      selected.every((id) => this.#library.deleted.has(id)) ? [...selected, cursor] : selected;
    return one.shown === other.shown || whom(one).some((id) => whom(other).includes(id));
  }

  /** Whether these are the selected rows, else the one under the cursor; some may be deleted by now, or were when it came. */
  isFor({ selected, cursor }: Typed, ids: readonly string[]): boolean {
    const isGone = (id: string) => this.#library.deleted.has(id);
    if (selected.every(isGone) && ids.join() === cursor) return true;
    return ids.every((id) => selected.includes(id)) && selected.every((id) => ids.includes(id) || isGone(id));
  }
}

const letter = (number: number) => String.fromCodePoint(0x4e00 + number);

/** Types and does all that, and looks for each text in the record it was typed for. */
async function expectNoneLost(all: readonly Step[]): Promise<void> {
  const both = new Both();
  await both.settle();
  for (const [number, step] of all.entries()) await both.take(step, number);
  await both.settle();
  // Each name begins with its record; only where several were selected one text is of all.
  if (!all.some((step) => step.do === "select"))
    for (const { ids, text } of both.stored)
      expect(text.slice(0, 2), `${text} is in ${ids.join()}`).toMatch(new RegExp(`^(${ids.join()}:|[^:]*$)`));
  for (const [index, typed] of both.typed.entries()) {
    const { text, place } = typed;
    const first = both.stored.find((one) => one.text.includes(text));
    if (first !== undefined) {
      expect(both.isFor(typed, first.ids), `${text} is in ${first.ids.join()}`).toBe(true);
      continue;
    }
    if (typed.isUndone === true) continue;
    const isTypedOver = both.typed
      .slice(index + 1)
      .some((one) => one.isOver && one.place === place && both.isSame(one, typed));
    // By itself nothing is lost but what was no number.
    const isKept = all.some((step) => step.do === "plugin" || step.do === "press") || text.startsWith("x");
    if (!isTypedOver) expect(isKept, `${text} was not stored`).toBe(true);
    if (!isTypedOver) expect([...both.told, both.standing].join("\n"), text).toContain(text);
  }
}

it("stores every letter in the record it was typed for, or tells that it is lost", async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(steps, { minLength: 8, maxLength: 40, size: "max" }), expectNoneLost),
    { numRuns: 1_000 },
  );
  // A thousand sessions take more than the usual five seconds on a slow machine that does other things too.
}, 30_000);

it("stores what is typed after a press in the record that shows, though the cursor stands on another row", async () => {
  await expectNoneLost([
    // The cursor comes to the next row while the details already show the last one.
    { do: "plugin", what: "delete" },
    { do: "plugin", what: "jump" },
    { do: "toUser", count: 1 },
    { do: "press", what: "jump" },
    { do: "toPlugin", count: 2 },
    { do: "toUser", count: 2 },
    { do: "press", what: "count" },
    { do: "letter", isOver: true },
  ]);
});

it.each<{ readonly what: string; readonly all: readonly Step[] }>([
  {
    what: "typed before the record showed",
    all: [
      { do: "cursor", at: 1 },
      { do: "letter", isOver: true },
      { do: "toPlugin", count: 1 },
      { do: "toUser", count: 1 },
      { do: "undo" },
    ],
  },
  {
    what: "typed while the details showed two others",
    all: [
      { do: "cursor", at: 1 },
      { do: "plugin", what: "jump" },
      { do: "letter", isOver: true },
      { do: "toUser", count: 1 },
      { do: "letter", isOver: false },
      { do: "toPlugin", count: 1 },
      { do: "toUser", count: 1 },
      { do: "undo" },
      { do: "undo" },
    ],
  },
  {
    what: "typed over a text that the plugin changed meanwhile",
    all: [
      { do: "cursor", at: 1 },
      { do: "plugin", what: "rename" },
      { do: "letter", isOver: false },
      { do: "toUser", count: 1 },
      { do: "toPlugin", count: 1 },
      { do: "letter", isOver: true },
      { do: "undo" },
    ],
  },
  {
    what: "typed for the record before, on the way to the next one",
    all: [
      { do: "press", what: "count" },
      { do: "letter", isOver: false },
      { do: "letter", isOver: true },
      { do: "cursor", at: 1 },
      { do: "toPlugin", count: 1 },
      { do: "toUser", count: 1 },
      { do: "undo" },
    ],
  },
  {
    what: "typed before the tab moved to another window",
    all: [
      { do: "cursor", at: 1 },
      { do: "letter", isOver: true },
      { do: "toPlugin", count: 1 },
      { do: "toUser", count: 1 },
      { do: "move" },
      { do: "undo" },
      { do: "letter", isOver: true },
      { do: "undo" },
    ],
  },
])("never brings the text of another record back with an undo of what was $what", async ({ all }) => {
  await expectNoneLost(all);
});

it("does not show in a field what was typed after a press for the record before", async () => {
  const both = new Both();
  await both.settle();
  const all: readonly Step[] = [
    { do: "press", what: "count" },
    { do: "plugin", what: "jump" },
    { do: "letter", isOver: false },
    { do: "toUser", count: 1 },
  ];
  for (const [number, step] of all.entries()) await both.take(step, number);
  expect(both.name).toBe("d:old");
  await both.settle();
  expect(both.told.join()).toContain(letter(2));
});
