import { readdir, utimes } from "node:fs/promises";
import { join } from "node:path";
import { removePath } from "../fixtures.ts";
import { writePhotos } from "../photos.ts";
import { makeThumbnails, missingPlugin, RENDITIONS_PLUGIN, THUMBNAIL_EDGE } from "../plugin-calls.ts";
import { type BenchContext, diskPath, FIXTURES, type Scenario, vfsPath } from "../scenario.ts";

/** Pictures a browser loads at once from one address. */
const PARALLEL = 6;

/** The core keeps thumbnails by the file's time: with another time all are made again. */
async function touchAll(dir: string): Promise<void> {
  const now = new Date();
  for (const name of await readdir(dir)) await utimes(join(dir, name), now, now);
}

const photos = (context: BenchContext) => diskPath(context.roots.a, FIXTURES.photos);

/** Thumbnails of one folder with large photos, made by the renditions plugin. */
export const thumbnailScenario: Scenario = {
  id: "thumbnails",
  title: "Thumbnails of a folder with large photos (renditions plugin)",
  heavy: true,
  units: { ms: "ms", picturesPerSecond: "1/s", bytes: "B" },
  parameters: (sizes) => ({ photos: sizes.photos, edge: THUMBNAIL_EDGE, parallel: PARALLEL }),
  unsupported: (context) => missingPlugin(context, RENDITIONS_PLUGIN),
  prepare: (context) =>
    writePhotos(photos(context), {
      photos: context.sizes.photos,
      scale: context.sizes.photos > 1 ? 1 : 8,
    }),
  before: (context) => touchAll(photos(context)),
  async run(context) {
    const paths = (await readdir(photos(context))).map((name) =>
      vfsPath(context.roots.a, FIXTURES.photos, name),
    );
    const started = performance.now();
    const made = await makeThumbnails(context, paths, PARALLEL);
    const ms = performance.now() - started;
    // Not their sizes: another codec makes other bytes. The metric shows how many.
    context.answer(made.map(({ path, type }) => ({ path, type })));
    const bytes = made.reduce((sum, one) => sum + one.bytes, 0);
    return { ms, picturesPerSecond: made.length / (ms / 1000), bytes };
  },
  cleanup: (context) => removePath(photos(context)),
};
