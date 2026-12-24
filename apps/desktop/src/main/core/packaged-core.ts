import { readFile } from "node:fs/promises";
import { join } from "node:path";

/** What the staging wrote into the `package.json` of a packaged app's application folder. */
export interface PackagedCore {
  readonly version: string;
  /** The core in the package, `node` or `rust` (`desktopCore`, tooling/docker/stage-runtime.mjs). */
  readonly core: string;
}

export async function readPackagedCore(appDir: string): Promise<PackagedCore> {
  const file = join(appDir, "package.json");
  const manifest = JSON.parse(await readFile(file, "utf8")) as Readonly<Record<string, unknown>>;
  const { version, desktopCore } = manifest;
  if (typeof version !== "string" || typeof desktopCore !== "string") {
    throw new Error(`${file} does not name the version and the core of this app`);
  }
  return { version, core: desktopCore };
}
