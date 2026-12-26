import { definePlugin } from "@fdash-app/plugin-sdk/server";
import { duplicates } from "../../../packages/plugin-sdk/src/screen/samples/duplicates.ts";
import { greeting } from "../../../packages/plugin-sdk/src/screen/samples/greeting.ts";
import { hardCases } from "../../../packages/plugin-sdk/src/screen/samples/hard-cases.ts";
import { importer } from "../../../packages/plugin-sdk/src/screen/samples/importer.ts";
import { rename } from "../../../packages/plugin-sdk/src/screen/samples/rename.ts";
import { albumList } from "./albums.ts";
import { backup } from "./backup.ts";
import { covers } from "./covers.ts";
import { library } from "./library.ts";
import { notes } from "./notes.ts";
import { TASKS } from "./tasks.ts";

/** The samples of the SDK as a plugin that works, with tasks that only pretend. */
const plugin = definePlugin({
  screens: {
    "sample-screens.library": library,
    "sample-screens.greeting": greeting,
    "sample-screens.importer": importer,
    "sample-screens.duplicates": duplicates,
    "sample-screens.rename": rename,
    "sample-screens.hard-cases": hardCases,
    "sample-screens.covers": covers,
    "sample-screens.notes": notes,
    "sample-screens.albums": albumList,
    "sample-screens.backup": backup,
  },
  tasks: TASKS,
});

export { plugin as default };
