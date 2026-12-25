import { copyFile, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const RECORDED = "recorded-plugin.js";
/** The hostile plugin looks at its own process and files, so it runs as it is. */
const AS_IT_IS = ["intruder"];

/** Makes the JavaScript plugins in the folder say what they call and what is called in them (`api-coverage/record.ts`). */
export async function recordPlugins(folder: string): Promise<void> {
  for (const id of await readdir(folder)) {
    const file = join(folder, id, "manifest.json");
    const manifest = JSON.parse(await readFile(file, "utf8")) as { entry?: { server?: string } };
    if (AS_IT_IS.includes(id) || manifest.entry?.server !== "server.js") continue;
    await copyFile(join(import.meta.dirname, RECORDED), join(folder, id, RECORDED));
    await writeFile(file, JSON.stringify({ ...manifest, entry: { ...manifest.entry, server: RECORDED } }));
  }
}
