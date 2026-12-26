// Builds the plugin of the described screens into a folder: `node tooling/sample-screens/build.mjs <folder>`.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

const SCREENS = {
  library: "Library",
  greeting: "Greeting",
  importer: "Importer",
  duplicates: "Duplicates",
  rename: "Rename",
  "hard-cases": "Hard cases",
  covers: "Covers",
  notes: "Notes",
  albums: "Albums",
  backup: "Backup",
};

/** `when`: where the menu offers its commands; without it everywhere. */
const manifestOf = (when) => ({
  id: "sample-screens",
  name: "Sample screens",
  version: "1.0.0",
  api: "^0.6.1",
  entry: { server: "server.js" },
  capabilities: { requires: ["tasks", "commands", "screens"], uses: [] },
  permissions: { fs: "read", network: [] },
  contributes: {
    commands: Object.entries(SCREENS).map(([id, title]) => ({
      id: `sample-screens.open-${id}`,
      title: `Open ${title}`,
      placements: ["contextMenu"],
      ...(when === undefined ? {} : { when }),
      page: `sample-screens.${id}`,
    })),
    screens: Object.entries(SCREENS).map(([id, title]) => ({ id: `sample-screens.${id}`, title })),
    settings: {
      type: "object",
      properties: {
        size: {
          ...{ type: "string", title: "Size of covers", default: "small" },
          ...{ enum: ["small", "large"], enumTitles: ["Small", "Large"] },
        },
      },
    },
  },
});

const logo = (colour) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 60"><text x="4" y="42" font-family="sans-serif" font-size="40" font-weight="700" fill="${colour}">Sample</text></svg>\n`;

export async function buildScreensPlugin(folder, when) {
  await mkdir(join(folder, "assets"), { recursive: true });
  const bundle = await rolldown({
    input: fileURLToPath(new URL("src/plugin.mjs", import.meta.url)),
    platform: "neutral",
    resolve: { conditionNames: ["@fdash-app/source", "import", "default"] },
  });
  await bundle.write({ file: join(folder, "server.js"), format: "esm" });
  await writeFile(join(folder, "manifest.json"), JSON.stringify(manifestOf(when), null, 2));
  await writeFile(join(folder, "assets", "logo.svg"), logo("#1a1a1a"));
  await writeFile(join(folder, "assets", "logo-dark.svg"), logo("#f2f2f2"));
}

const [folder] = process.argv.slice(2);
if (import.meta.main) await buildScreensPlugin(folder);
