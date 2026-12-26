import type { ScreenDefinition } from "../screen/screen.ts";
import type { OpenScreenOptions } from "./open-screen.ts";

/**
 * What the preview shows: screens by their names, each with the data to show it with, by what is special about it ("empty",
 * "long", "failed"). A sample is what `openScreen` takes, so tests and previews share them. The file exports it as
 * `previews`: `export const previews = { Greeting: { screen: greeting, samples: { empty: {}, "a name": { kv: { name: "Ada" } } } } } satisfies ScreenPreviews`.
 */
export type ScreenPreviews = Readonly<
  Record<
    string,
    { readonly screen: ScreenDefinition; readonly samples: Readonly<Record<string, OpenScreenOptions>> }
  >
>;
