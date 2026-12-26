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
  mood: string;
  isDone: boolean;
}

/** Songs with a section only some have, a button that hides the song it was pressed for, and one that goes to the next. */
function songs(isAsync = false, isNoteEntered: false | "stays" | "goes on" = false) {
  const all: Song[] = ["s0", "s1", "s2"].map((id, at) => ({
    id,
    artist: at === 1 ? undefined : "Somebody",
    album: "Something",
    note: "",
    mood: "",
    isDone: false,
  }));
  let current = "s0";
  const go = (id: string) => {
    current = id;
  };
  const next = (song: Song | undefined) => go(all[all.findIndex(({ id }) => id === song?.id) + 1]?.id ?? "");
  const definition = screen(({ after }) => () => {
    const open = all.filter(({ isDone }) => !isDone);
    const song = open.find(({ id }) => id === current) ?? open[0];
    return [
      ui.split(
        [
          ui.table("Songs", open, {
            rowKey: ({ id }) => id,
            onCursor: async ({ id }) => {
              if (isAsync) await new Promise<void>((resolve) => after(400, resolve));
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
            ui.textField("Note", song.note, (typed) => void Object.assign(song, { note: typed }), {
              ...(isNoteEntered === false
                ? {}
                : {
                    onSubmit: () => {
                      if (isNoteEntered === "goes on") next(song);
                    },
                  }),
            }),
            ui.textField("Mood", song.mood, (typed) => void Object.assign(song, { mood: typed })),
          ],
        },
      ),
      ui.button("Done", () => void Object.assign(song ?? {}, { isDone: true })),
      ui.button("Next", () => next(song)),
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

  it("changes nothing of the record once it is undone", async () => {
    const { all, definition } = songs();
    all[0] = { ...(all[0] as Song), note: "old A" };
    all[1] = { ...(all[1] as Song), note: "old B" };
    const line = new SlowLine(definition, 100);
    await line.settle();
    const change = (value: string, from: number, isUndo?: true) =>
      line.user.change(line.id("Note"), value, { from, caret: value.length, ...(isUndo && { isUndo }) });
    line.user.cursorTo(line.id("Songs"), 1);
    change("", 0);
    change("n", 0);
    change("", 0, true);
    change("old A", 0, true);
    // What was typed for the record before is not undone in this one.
    change("old", 5, true);
    expect(line.shown("Note")).toBe("old A");
    await line.settle();
    expect(all.map(({ note }) => note)).toEqual(["old A", "old B", ""]);
    expect(line.shown("Note")).toBe("old B");
    expect(line.told).not.toContain("old A");
  });

  it("is stored when it happens to be the text of the record before", async () => {
    const { all, definition } = songs();
    all[0] = { ...(all[0] as Song), note: "1986" };
    const line = new SlowLine(definition, 100);
    await line.settle();
    line.user.cursorTo(line.id("Songs"), 1);
    await line.type("Note", "1986", () => 5);
    await line.settle();
    expect(all.map(({ note }) => note)).toEqual(["1986", "1986", ""]);
  });

  it("is stored after Enter in a field of the same record", async () => {
    const { all, definition } = songs(false, "stays");
    const line = new SlowLine(definition, 100);
    await line.settle();
    line.user.cursorTo(line.id("Songs"), 1);
    await line.type("Note", "Good", () => 5);
    line.user.act({ type: "submit", id: line.id("Note") });
    await line.type("Mood", "Calm", () => 5);
    line.user.act({ type: "submit", id: line.id("Note") });
    await line.type("Mood", "Calmer", () => 5);
    await line.settle();
    expect(all.map(({ note, mood }) => [note, mood])).toEqual([
      ["", ""],
      ["Good", "Calmer"],
      ["", ""],
    ]);
  });

  it("is told after an Enter that led to another record", async () => {
    const { all, definition } = songs(false, "goes on");
    const line = new SlowLine(definition, 100);
    await line.settle();
    line.user.cursorTo(line.id("Songs"), 1);
    await line.type("Note", "Good", () => 5);
    line.user.act({ type: "submit", id: line.id("Note") });
    await line.type("Mood", "Calm", () => 5);
    await line.settle();
    expect(all.map(({ note, mood }) => [note, mood])).toEqual([
      ["", ""],
      ["Good", ""],
      ["", ""],
    ]);
    expect(line.told).toContain("Calm");
  });

  it("warns the author who goes to a row only after waiting for something", async () => {
    const { definition } = songs(true);
    const line = new SlowLine(definition, 100);
    await line.settle();
    line.user.cursorTo(line.id("Songs"), 1);
    await line.settle();
    await line.wait(600);
    expect(line.log.join()).toContain("onCursor");
  });

  it("warns that author too when the user typed meanwhile", async () => {
    const { definition } = songs(true);
    const line = new SlowLine(definition, 100);
    await line.settle();
    line.user.cursorTo(line.id("Songs"), 1);
    await line.wait(10);
    await line.type("Mood", "Calm", () => 5);
    await line.settle();
    await line.wait(600);
    expect(line.log.join()).toContain("onCursor");
  });
});
