import { readFile } from "node:fs/promises";
import { join } from "node:path";

/** The core's version, which the staging (tooling/docker/stage-runtime.mjs) wrote into the application folder. */
export async function readPackagedVersion(appDir: string): Promise<string> {
  const file = join(appDir, "package.json");
  const { version } = JSON.parse(await readFile(file, "utf8")) as Readonly<Record<string, unknown>>;
  if (typeof version !== "string") throw new Error(`${file} does not name the version of this app's core`);
  return version;
}
