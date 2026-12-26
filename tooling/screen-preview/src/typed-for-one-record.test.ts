import type { ScreenMessage, ScreenUpdate } from "@fdash-app/contracts";
import { screen, ui } from "@fdash-app/plugin-sdk/screen";
import { ScreenSession } from "@fdash-app/web-core";
import * as fc from "fast-check";
import { expect, it } from "vitest";
import { TestSession } from "../../../packages/plugin-sdk/src/testing/test-session.ts";

interface Song {
  readonly id: string;
  name: string;
  year: number | undefined;
}

/** What the plugin does by itself. */
type ByItself = "delete" | "reverse" | "jump" | "rename";

/** Songs in a table that is worked in like a spreadsheet, with details that show the selected ones or the one under the cursor. */
function library(stored: (songs: readonly Song[], text: string) => void) {
  let songs: Song[] = ["a", "b", "c", "d"].map((id) => ({ id, name: `${id}:old`, year: undefined }));
  let current = "a";
  let selected = new Set<string>();
  let isSlow = false;
  let redraw: () => void = () => undefined;
  const shown = () => songs.filter(({ id }) => (selected.size > 0 ? selected.has(id) : id === current));
  const store = async (typed: string) => {
    const chosen = shown();
    if (isSlow) await Promise.resolve();
    for (const song of chosen) song.name = typed;
    stored(chosen, typed);
  };
  const definition = screen((context) => {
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
    ];
  });
  const byItself = (what: ByItself) => {
    if (what === "delete") songs = songs.filter(({ id }) => id !== current);
    else if (what === "reverse") songs = [...songs].reverse();
    else if (what === "jump") {
      selected = new Set();
      current = songs.at(-1)?.id ?? "";
    } else for (const song of songs) song.name = `${song.id}:new`;
    isSlow = !isSlow;
    redraw();
  };
  return { definition, byItself, shown };
}

type Step =
  | { readonly do: "type"; readonly field: "Name" | "Year"; readonly isWrong: boolean }
  | { readonly do: "cell"; readonly at: number }
  | { readonly do: "cursor"; readonly at: number }
  | { readonly do: "select"; readonly at: number }
  | { readonly do: "plugin"; readonly what: ByItself }
  | { readonly do: "toPlugin" | "toUser"; readonly count: number };

const at = fc.nat(3);
const typing = fc.record({
  do: fc.constant("type" as const),
  field: fc.constantFrom("Name" as const, "Year" as const),
  isWrong: fc.boolean(),
});
const steps: fc.Arbitrary<Step> = fc.oneof(
  { weight: 4, arbitrary: typing },
  { weight: 3, arbitrary: fc.record({ do: fc.constant("cursor" as const), at }) },
  fc.record({ do: fc.constant("cell" as const), at }),
  fc.record({ do: fc.constant("select" as const), at }),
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

/** The screen on one side, the user interface on the other, and both ways take as long as the test says. */
class Both {
  readonly stored: { readonly ids: readonly string[]; readonly text: string }[] = [];
  /** Every text that a user could have read as lost. */
  readonly told: string[] = [];
  readonly typed: { readonly ids: readonly string[]; readonly place: string; readonly text: string }[] = [];
  readonly #library = library((songs, text) => this.stored.push({ ids: songs.map(({ id }) => id), text }));
  readonly #plugin = new TestSession(this.#library.definition, {}, {});
  readonly #user: ScreenSession;
  #toPlugin: ScreenMessage[] = [];
  #heard = 0;
  #n = 0;

  constructor() {
    this.#user = new ScreenSession(
      (message) => {
        this.#n += 1;
        this.#toPlugin.push({ ...message, n: this.#n });
        return this.#n;
      },
      () => undefined,
    );
  }

  async settle(): Promise<void> {
    for (let turn = 0; turn < 6; turn += 1) {
      await this.#say(this.#toPlugin.length);
      this.#draw(this.#plugin.updates.length);
    }
  }

  async #say(count: number): Promise<void> {
    this.#plugin.session.receive(this.#toPlugin.splice(0, count));
    await this.#plugin.pass(40);
  }

  #draw(count: number): void {
    const updates: readonly ScreenUpdate[] = this.#plugin.updates.slice(this.#heard, this.#heard + count);
    this.#heard += updates.length;
    for (const update of updates) {
      expect(this.#user.update(update).ok).toBe(true);
      this.told.push(JSON.stringify([update.elements, update.rows, this.#user.view.notices]));
    }
  }

  /** What stands in fields as the user typed it. */
  get standing(): readonly string[] {
    return [...this.#user.view.drafts.values()].map(({ value }) => String(value));
  }

  async take(step: Step, number: number): Promise<void> {
    const { view } = this.#user;
    const [table] = [...view.screen.elements.values()].filter((one) => one.type === "table");
    if (table === undefined) return;
    if (step.do === "toPlugin") await this.#say(step.count);
    else if (step.do === "toUser") this.#draw(step.count);
    else if (step.do === "plugin") {
      this.#library.byItself(step.what);
      await this.#plugin.pass(40);
    } else if (step.do === "cursor") this.#user.cursorTo(table.id, Math.min(step.at, table.rowCount - 1));
    else if (step.do === "type") this.#type(step.field, step.isWrong ? `x${number}` : `${1_000 + number}`);
    else if (step.do === "select" || step.do === "cell") {
      const row = view.screen.rows.get(table.id)?.get(step.at);
      if (row === undefined) return;
      if (step.do === "select")
        this.#user.act({ type: "select", id: table.id, row: row.key, selected: row.selected !== true });
      else {
        const text = `${1_000 + number}`;
        this.typed.push({ ids: [row.key], place: `cell ${row.key}`, text });
        this.#user.edit({ table: table.id, row: row.key, column: table.columns[0]?.key ?? "" }, text);
      }
    }
  }

  #type(label: string, text: string): void {
    const { elements, rows } = this.#user.view.screen;
    const field = [...elements.values()].find((one) => one.type === "textField" && one.label === label);
    const split = [...elements.values()].find((one) => one.type === "split");
    if (field === undefined || split?.type !== "split") return;
    this.#user.change(field.id, text);
    const isTaken = this.#user.view.drafts.get(field.id)?.value === text;
    if (!isTaken) return;
    // Whom the user sees: the selected rows, else the one under the cursor.
    const [table = "", all] = [...rows][0] ?? [];
    const selected = [...(all?.values() ?? [])].filter((row) => row.selected === true);
    const cursor = this.#user.view.tables.get(table)?.cursor.row ?? "";
    const ids = selected.length > 0 ? selected.map(({ key }) => key) : [cursor];
    this.typed.push({ ids, place: field.id, text });
  }
}

it("stores what was typed for one record in that one, or tells that it is lost", async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(steps, { minLength: 8, maxLength: 30, size: "max" }), async (all) => {
      const both = new Both();
      await both.settle();
      for (const [number, step] of all.entries()) await both.take(step, number);
      await both.settle();
      for (const { ids, text } of both.stored) {
        const typed = both.typed.find((one) => one.text === text);
        expect([...ids].sort(), text).toEqual([...(typed?.ids ?? [])].sort());
      }
      for (const [index, { place, text }] of both.typed.entries()) {
        const isTypedOver = both.typed.slice(index + 1).some((one) => one.place === place);
        const isKept = both.stored.some((one) => one.text === text) || both.standing.includes(text);
        if (!isTypedOver && !isKept) expect(both.told.join("\n"), text).toContain(text);
      }
    }),
    { numRuns: 1_000 },
  );
});
