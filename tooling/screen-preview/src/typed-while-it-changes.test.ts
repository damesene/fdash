import { screen, ui } from "@fdash-app/plugin-sdk/screen";
import { describe, expect, it } from "vitest";
import { SlowLine } from "./slow-line.ts";

/** Fast, for a line of 100 ms each way. */
const speed = () => 20;

describe("a field that becomes something else while it is typed into", () => {
  it("does not hand its text to another field at its place", async () => {
    const film = { title: "", artist: "" };
    const line = new SlowLine(
      screen(() => () => [
        film.title === ""
          ? ui.textField("Title", film.title, (typed) => void Object.assign(film, { title: typed }))
          : ui.textField("Artist", film.artist, (typed) => void Object.assign(film, { artist: typed })),
      ]),
      100,
    );
    await line.settle();
    const id = line.id("Title");
    for (const text of ["h", "he", "hel", "hell", "hello"]) {
      line.user.change(id, text, { from: text.length - 1, caret: text.length });
      await line.wait(20);
    }
    await line.settle();
    expect(film).toEqual({ title: "h", artist: "" });
    expect(line.told).toContain("hello");
    expect(line.shown("Artist")).toBe("");
  });

  it("tells the text when no field is there any more", async () => {
    let title = "";
    const line = new SlowLine(
      screen(() => () => [
        title === ""
          ? ui.textField("Title", title, (typed) => {
              title = typed;
            })
          : ui.text("Thank you"),
      ]),
      100,
    );
    await line.settle();
    await line.type("Title", "hello", speed);
    await line.settle();
    expect(title).toBe("h");
    expect(line.told).toContain("hello");
  });

  it("goes on in a field whose label changes, when the author named it", async () => {
    let title = "";
    const line = new SlowLine(
      screen(() => () => [
        ui.textField(
          `Title (${title.length})`,
          title,
          (typed) => {
            title = typed;
          },
          { key: "title" },
        ),
      ]),
      100,
    );
    await line.settle();
    const id = line.id("Title (0)");
    for (const text of ["h", "he", "hel", "hell", "hello"]) {
      line.user.change(id, text, { from: text.length - 1, caret: text.length });
      await line.wait(70);
    }
    await line.settle();
    expect(title).toBe("hello");
    expect(line.told).not.toContain("hel");
  });
});

interface Song {
  readonly id: string;
  artist: string | undefined;
  album: string;
  note: string;
  isDone: boolean;
}

/** Songs with a section only some have, a button that hides the song it was pressed for, and one that goes to the next. */
function songs(isAsync = false) {
  const all: Song[] = ["s0", "s1", "s2"].map((id, at) => ({
    id,
    artist: at === 1 ? undefined : "Somebody",
    album: "Something",
    note: "",
    isDone: false,
  }));
  let current = "s0";
  const go = (id: string) => {
    current = id;
  };
  const definition = screen(({ after }) => () => {
    const open = all.filter(({ isDone }) => !isDone);
    const song = open.find(({ id }) => id === current) ?? open[0];
    return [
      ui.split(
        [
          ui.table("Songs", open, {
            rowKey: ({ id }) => id,
            onCursor: async ({ id }) => {
              if (isAsync) await new Promise<void>((resolve) => after(50, resolve));
              go(id);
            },
            columns: [{ title: "Id", value: ({ id }) => id }],
          }),
        ],
        song && {
          key: song.id,
          title: song.id,
          onClose: () => undefined,
          parts: [
            song.artist !== undefined &&
              ui.section("Artist", [
                ui.textField("Name", song.artist, (typed) => void Object.assign(song, { artist: typed })),
              ]),
            ui.section("Album", [
              ui.textField("Name", song.album, (typed) => void Object.assign(song, { album: typed })),
            ]),
            ui.textField("Note", song.note, (typed) => void Object.assign(song, { note: typed })),
          ],
        },
      ),
      ui.button("Done", () => void Object.assign(song ?? {}, { isDone: true })),
      ui.button("Next", () => go(all[all.findIndex(({ id }) => id === song?.id) + 1]?.id ?? "")),
      ui.button("Count", () => undefined),
    ];
  });
  return { all, definition };
}

describe("what is typed before the plugin has answered a step", () => {
  it("does not go into a field with the same label in another section", async () => {
    const { all, definition } = songs();
    const line = new SlowLine(definition, 100);
    await line.settle();
    line.user.cursorTo(line.id("Songs"), 1);
    await line.type("Name", "Nobody", speed);
    await line.settle();
    expect(all.map(({ album }) => album)).toEqual(["Something", "Something", "Something"]);
    expect(line.told).toContain("Nobody");
  });

  it.each(["Done", "Next"])("is not for the record that '%s' leads to by itself", async (button) => {
    const { all, definition } = songs();
    const line = new SlowLine(definition, 100);
    await line.settle();
    line.user.act({ type: "press", id: line.id(button) });
    await line.type("Note", "Good", speed);
    await line.settle();
    expect(all.map(({ note }) => note)).toEqual(["", "", ""]);
    expect(line.told).toContain("Good");
  });

  it("is stored when the press changed nothing of the record", async () => {
    const { all, definition } = songs();
    const line = new SlowLine(definition, 100);
    await line.settle();
    line.user.act({ type: "press", id: line.id("Count") });
    await line.type("Note", "Good", speed);
    await line.settle();
    expect(all.map(({ note }) => note)).toEqual(["Good", "", ""]);
  });

  it("warns the author who goes to a row only after waiting for something", async () => {
    const { definition } = songs(true);
    const line = new SlowLine(definition, 100);
    await line.settle();
    line.user.cursorTo(line.id("Songs"), 1);
    await line.settle();
    await line.wait(200);
    expect(line.log.join()).toContain("onCursor");
  });
});
