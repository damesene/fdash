import { screen, ui } from "@fdash-app/plugin-sdk/screen";
import * as fc from "fast-check";
import { expect, it } from "vitest";
import { SlowLine } from "./slow-line.ts";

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

function started(delay: number) {
  const { definition, ...stored } = library();
  return Object.assign(new SlowLine(definition, delay), { library: stored });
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
      const line = started(delay);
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
      const line = started(delay);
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
      const line = started(delay);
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
