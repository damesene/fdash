import { describe, expect, it } from "vitest";
import { definePlugin } from "../define-plugin.ts";
import { type ScreenTask, screen, ui } from "../screen.ts";
import { createPluginHarness } from "./harness.ts";
import { openScreen } from "./open-screen.ts";

const place = (name: string) => ({
  rootId: "test",
  mounts: [],
  segments: [{ tag: "text" as const, val: name }],
});

const songs = screen(async ({ kv, startTask, savedState, chooseFiles, showFile }) => {
  let titles = await kv.get<string[]>("titles", []);
  const saved = savedState({ filter: "" });
  let search: ScreenTask | undefined;
  let details: string | undefined;
  return () => [
    ui.textField("Filter", saved.filter, (typed) => {
      saved.filter = typed;
    }),
    ui.button("Look for songs", async () => {
      search = await startTask("demo.look", { count: 2 }, "Looking");
      await search.done;
      titles = await kv.get("titles", []);
    }),
    ui.button("Add a folder", async () => {
      for (const { displayName } of await chooseFiles()) titles.push(displayName);
    }),
    ui.button("Never", () => undefined, { disabled: true }),
    search?.error && ui.banner(search.error, { tone: "error" }),
    ui.split(
      [
        ui.table(
          "Songs",
          titles.filter((title) => title.includes(saved.filter)),
          {
            rowKey: (title) => title,
            onOpen: (title) => {
              details = title;
            },
            actions: (title) => [ui.button("Show", () => showFile(place(title)))],
            columns: [{ title: "Title", value: (title) => title }],
          },
        ),
      ],
      details !== undefined && {
        key: details,
        title: details,
        parts: [ui.text("One song")],
        onClose: () => {
          details = undefined;
        },
      },
    ),
  ];
});

const plugin = definePlugin({
  tasks: {
    "demo.look": async (input, t) => {
      const { count } = input as { count: number };
      if (count > 1) await t.kv.set("user", "titles", ["A", "B"]);
      return {};
    },
  },
});

describe("openScreen", () => {
  it("runs the tasks of the screen in a harness, with the same stored data", async () => {
    const harness = createPluginHarness(plugin);
    const test = await openScreen(songs, { harness });
    await test.press("Look for songs");
    expect(test.rows().map(({ key }) => key)).toEqual(["A", "B"]);
    expect(test.kv.get("titles")).toEqual(["A", "B"]);
  });

  it("finds things by what the user reads, and says what is there otherwise", async () => {
    const test = await openScreen(songs, { kv: { titles: ["A", "B"] } });
    await test.type("Filter", "B");
    expect(test.rows().map(({ key }) => key)).toEqual(["B"]);
    await test.open("B");
    expect(test.texts).toContain("One song");
    await test.dismiss();
    expect(test.texts).not.toContain("One song");
    await expect(async () => test.press("Look")).rejects.toThrow(
      "The screen has not a button 'Look', but 'Look for songs', 'Add a folder', 'Never'",
    );
    await expect(async () => test.press("Never")).rejects.toThrow("disabled");
    await expect(async () => test.open("A")).rejects.toThrow("The table 'Songs' has no row 'A', but 'B'");
  });

  it("answers what the screen asks of fdash, and brings it back with its state", async () => {
    const asked: string[] = [];
    const test = await openScreen(songs, {
      kv: { titles: ["A"] },
      onCall: (call) => {
        asked.push(call.name);
        if (call.name === "showFile") throw new Error("It is gone");
        return undefined;
      },
    });
    await test.press("Show", { row: "A" });
    expect(asked).toEqual(["showFile"]);
    expect(test.rows()[0]?.actions?.[0]).toMatchObject({ error: "It is gone" });
    await test.type("Filter", "A");
    await test.pass(1_000);
    const again = await openScreen(songs, {
      state: test.state,
      files: [{ key: "x", path: place("x"), displayName: "x", kind: "file" }],
    });
    expect(again.element("textField", "Filter").value).toBe("A");
  });

  it("gives the error of a screen that does not open", async () => {
    const broken = screen(() => {
      throw new Error("No data");
    });
    await expect(openScreen(broken)).rejects.toThrow("No data");
  });
});
