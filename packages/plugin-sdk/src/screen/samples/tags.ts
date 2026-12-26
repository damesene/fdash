import { screen } from "../screen.ts";
import type { ScreenTask } from "../screen-tasks.ts";
import { ui } from "../ui.ts";

interface Track {
  readonly path: string;
  artist: string;
  title: string;
  year?: number | undefined;
}

/** A table whose cells are edited, filled by a task of the plugin. */
export const tags = screen(({ files, kv, startTask, runTask }) => {
  let tracks: Track[] = [];
  let wanted = "";
  let reading: ScreenTask | undefined;

  async function read() {
    reading = await startTask("tags.read", { files }, "Reading tags");
    await reading.done;
    tracks = await kv.get("tracks", tracks);
  }

  return () => [
    ui.toolbar([
      ui.textField("Filter", wanted, (typed) => {
        wanted = typed;
      }),
      ui.button("Read again", read),
      ui.button("Write tags", () => runTask("tags.write", { tracks }, "Writing tags"), {
        style: "primary",
        disabled: tracks.length === 0,
      }),
    ]),
    reading && ui.progress(reading),
    ui.table(
      "Tracks",
      tracks.filter(({ title }) => title.includes(wanted)),
      {
        rowKey: (track) => track.path,
        columns: [
          {
            title: "Artist",
            value: (track) => track.artist,
            onEdit: (track, typed) => {
              track.artist = typed;
            },
          },
          {
            title: "Title",
            value: (track) => track.title,
            onEdit: (track, typed) => {
              track.title = typed;
            },
          },
          {
            title: "Year",
            kind: "number",
            min: 0,
            value: (track) => track.year,
            onEdit: (track, typed) => {
              track.year = typed;
            },
          },
        ],
        actions: (track) => [
          ui.button("Remove", () => {
            tracks = tracks.filter((one) => one.path !== track.path);
          }),
        ],
        empty: "Read the files to see their tags.",
      },
    ),
  ];
});
