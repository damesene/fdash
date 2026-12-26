import type { ScreenMessage, ScreenUpdate } from "@fdash-app/contracts";
import { screen, ui } from "@fdash-app/plugin-sdk/screen";
import { ScreenSession } from "@fdash-app/web-core";
import * as fc from "fast-check";
import { expect, it } from "vitest";
import { TestSession } from "../../../packages/plugin-sdk/src/testing/test-session.ts";

interface Track {
  readonly id: string;
  title: string;
  artist: string;
  album: string;
}

/** Tracks that a search leaves out, with the details of the selected ones or of the one under the cursor. */
function library() {
  const tracks: Track[] = ["hello", "help", "yellow", "jelly", "hollow", "mellow"].map((title, at) => ({
    id: `t${at}`,
    title,
    artist: "",
    album: "",
  }));
  let wanted = "";
  let current = "t0";
  const selected = new Set<string>();
  const definition = screen(() => () => {
    const found = tracks.filter(({ title }) => title.includes(wanted));
    const chosen = found.filter(({ id }) => (selected.size > 0 ? selected.has(id) : id === current));
    const [first] = chosen;
    const field = (label: string, name: "title" | "artist" | "album") =>
      ui.textField(label, first?.[name] ?? "", (typed) => {
        for (const track of chosen) track[name] = typed;
      });
    return [
      ui.textField("Search", wanted, (typed) => {
        wanted = typed;
      }),
      ui.split(
        [
          ui.table("Tracks", found, {
            rowKey: ({ id }) => id,
            cursor: current,
            onCursor: ({ id }) => {
              current = id;
            },
            selection: "rows",
            selected: ({ id }) => selected.has(id),
            onSelect: (rows, isSelected) => {
              for (const { id } of rows) isSelected ? selected.add(id) : selected.delete(id);
            },
            columns: [{ title: "Title", value: ({ title }) => title }],
          }),
        ],
        first !== undefined && {
          key: chosen.map(({ id }) => id),
          title: "Details",
          onClose: () => undefined,
          parts: [field("Title", "title"), field("Artist", "artist"), field("Album", "album")],
        },
      ),
    ];
  });
  return { definition, tracks, wanted: () => wanted };
}

/** A user in front of a screen whose plugin is `delay` ms away in each direction. */
class SlowLine {
  readonly library = library();
  readonly #plugin = new TestSession(this.library.definition, {}, {});
  readonly #delay: number;
  readonly user: ScreenSession;
  #now = 0;
  #n = 0;
  #heard = 0;
  /** What is on its way, by when it arrives. */
  #coming: { readonly at: number; readonly message?: ScreenMessage; readonly update?: ScreenUpdate }[] = [];

  constructor(delay: number) {
    this.#delay = delay;
    this.user = new ScreenSession(
      (message) => {
        this.#n += 1;
        this.#coming.push({ at: this.#now + this.#delay, message: { ...message, n: this.#n } });
        return this.#n;
      },
      () => undefined,
    );
  }

  async wait(ms: number): Promise<void> {
    const end = this.#now + ms;
    while (this.#now < end || this.#coming.some(({ at }) => at <= end)) {
      const [next] = this.#coming.sort((one, other) => one.at - other.at);
      if (next !== undefined && next.at <= this.#now) {
        this.#coming.shift();
        if (next.message !== undefined) this.#plugin.session.receive([next.message]);
        if (next.update !== undefined) expect(this.user.update(next.update).ok).toBe(true);
        await this.#pass(0);
      } else await this.#pass(Math.min(10, end - this.#now, (next?.at ?? end) - this.#now));
    }
  }

  /** Until all is said, answered and drawn. */
  async settle(): Promise<void> {
    await this.wait(2 * this.#delay + 100);
    for (let turn = 0; turn < 1_000 && !this.user.isSettled; turn += 1) await this.wait(100);
    expect(this.user.isSettled).toBe(true);
  }

  async #pass(ms: number): Promise<void> {
    await this.#plugin.pass(ms);
    this.#now += ms;
    this.#take();
  }

  #take(): void {
    for (const update of this.#plugin.updates.slice(this.#heard))
      this.#coming.push({ at: this.#now + this.#delay, update });
    this.#heard = this.#plugin.updates.length;
  }

  id(label: string): string {
    const found = [...this.user.view.screen.elements.values()].find(
      (one) => "label" in one && one.label === label,
    );
    return found?.id ?? "";
  }

  shown(label: string): string {
    const element = this.user.view.screen.elements.get(this.id(label));
    const own = element?.type === "textField" ? element.value : "";
    return String(this.user.view.drafts.get(this.id(label))?.value ?? own);
  }

  /** Types letter by letter; the first one takes the place of the text, as after Tab. */
  async type(label: string, text: string, gaps: () => number): Promise<void> {
    let isFirst = true;
    for (const letter of text) {
      const old = this.shown(label);
      const value = isFirst ? letter : old + letter;
      this.user.change(this.id(label), value, { from: isFirst ? 0 : old.length, caret: value.length });
      expect(this.shown(label)).toBe(value);
      isFirst = false;
      await this.wait(gaps());
    }
  }
}

const delays = fc.integer({ min: 0, max: 1_000 });
/** How long somebody takes from key to key. */
const speeds = fc.array(fc.integer({ min: 20, max: 400 }), { minLength: 1, maxLength: 20 });
const next = (gaps: readonly number[]) => {
  let at = 0;
  return () => gaps[at++ % gaps.length] ?? 0;
};

it("takes every letter of a search that filters rows away", async () => {
  await fc.assert(
    fc.asyncProperty(delays, speeds, async (delay, speed) => {
      const line = new SlowLine(delay);
      await line.settle();
      await line.type("Search", "hello", next(speed));
      expect(line.shown("Search")).toBe("hello");
      await line.settle();
      expect([line.library.wanted(), line.shown("Search")]).toEqual(["hello", "hello"]);
    }),
    { numRuns: 100 },
  );
});

it("stores a title typed after moving some rows in the last of them", async () => {
  await fc.assert(
    fc.asyncProperty(delays, speeds, fc.nat(300), async (delay, speed, pause) => {
      const line = new SlowLine(delay);
      const gap = next(speed);
      await line.settle();
      for (const at of [1, 2, 3]) {
        line.user.cursorTo(line.id("Tracks"), at);
        await line.wait(gap());
      }
      await line.wait(pause);
      await line.type("Title", "Great song", gap);
      // Goes on at once: what was typed is still for the row before.
      line.user.cursorTo(line.id("Tracks"), 4);
      await line.type("Artist", "Somebody", gap);
      await line.settle();
      const { tracks } = line.library;
      expect(tracks.map(({ title }) => title)).toEqual([
        "hello",
        "help",
        "yellow",
        "Great song",
        "hollow",
        "mellow",
      ]);
      expect(tracks.map(({ artist }) => artist)).toEqual(["", "", "", "", "Somebody", ""]);
      expect(line.user.view.notices).toEqual([]);
    }),
    { numRuns: 100 },
  );
});

it("stores fields that are filled one after the other right after rows were selected", async () => {
  await fc.assert(
    fc.asyncProperty(delays, fc.nat(30), fc.boolean(), async (delay, gap, isKnown) => {
      const line = new SlowLine(delay);
      await line.settle();
      const table = line.id("Tracks");
      line.user.act({ type: "select", id: table, row: "t1", to: "t3", selected: true, only: true });
      line.user.cursorTo(table, 3);
      for (const label of ["Title", "Artist", "Album"]) {
        // A password manager says nothing of the place, it only leaves a text.
        const at = isKnown ? { from: 0, caret: label.length } : undefined;
        line.user.change(line.id(label), label, at);
        await line.wait(gap);
      }
      await line.settle();
      const stored = line.library.tracks.map(({ title, artist, album }) => [title, artist, album].join());
      expect(stored).toEqual([
        "hello,,",
        "Title,Artist,Album",
        "Title,Artist,Album",
        "Title,Artist,Album",
        "hollow,,",
        "mellow,,",
      ]);
      expect(line.user.view.notices).toEqual([]);
    }),
    { numRuns: 100 },
  );
});
