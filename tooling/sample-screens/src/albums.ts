import { screen, ui } from "@fdash-app/plugin-sdk/screen";

interface Album {
  readonly key: number;
  isTicked: boolean;
}

const albums: readonly Album[] = Array.from({ length: 40 }, (_, key) => ({ key, isTicked: false }));
/** More than an update takes. */
const EVERY_FILE = Array.from({ length: 700 }, (_, at) => `${at} ${"file ".repeat(190)}`);

/** Nine columns of every kind, for a tab of any width, and a button that shows too much at once. */
export const albumList = screen(() => {
  let isAll = false;
  return () => [
    ui.button("Show every file", () => {
      isAll = true;
    }),
    ui.button("Show albums", () => {
      isAll = false;
    }),
    ...(isAll ? EVERY_FILE.map((file) => ui.text(file)) : []),
    ui.table("Albums", albums, {
      rowKey: ({ key }) => key,
      selected: ({ isTicked }) => isTicked,
      onSelect: (rows, isTicked) => {
        for (const row of rows) row.isTicked = isTicked;
      },
      actions: () => [ui.button("Read again", () => undefined)],
      columns: [
        { title: "Album artist", value: ({ key }) => `The Sample Orchestra ${key}` },
        { title: "Album", width: "wide", value: ({ key }) => `Songs of the long road, part ${key}` },
        { title: "Year", kind: "number", value: ({ key }) => 1_980 + key },
        { title: "Tracks", kind: "number", narrow: "below", value: () => 12 },
        { title: "Format", width: "fit", narrow: "hide", value: () => "FLAC, MP3" },
        { title: "Length", width: "fit", narrow: "hide", value: () => "1:02:03" },
        { title: "Genre", narrow: "below", value: () => "Orchestral" },
        { title: "Folder", kind: "path", narrow: "hide", value: ({ key }) => `music/sample/part ${key}` },
        { title: "To note", width: "fit", value: () => "It is here in several formats: flac, mp3" },
      ],
    }),
  ];
});
