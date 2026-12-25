import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { REPOSITORY_ROOT } from "@fdash-app/wit-codegen";
import { httpApi } from "./http-api.ts";
import type { CurrentApi, Fingerprint, StoredFingerprint } from "./judge.ts";
import { pluginApi } from "./plugin-api.ts";
import { lineOf } from "./versions.ts";

/** Holds a folder for each API, in it one for each supported line of versions (`plugin/0.6`), in it a file for each version. */
const API_FOLDER = "packages/contracts/api";
/** Those of the plugin API. */
export const PLUGIN_VERSIONS = `${API_FOLDER}/plugin`;

/** Every guarded API, by the name of its folder. */
export const readApis = async (): Promise<Readonly<Record<string, CurrentApi>>> => ({
  plugin: await pluginApi(),
  http: httpApi(),
});

const isVersionFile = (name: string) => /^\d+\.\d+\.\d+\.json$/.test(name);

/** The fingerprints of an API. A folder may hold other things made for its versions. */
export async function readFingerprints(name: string): Promise<readonly StoredFingerprint[]> {
  const folder = join(REPOSITORY_ROOT, API_FOLDER, name);
  const files = (await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => [])).filter(
    (entry) => entry.isFile() && dirname(entry.parentPath) === folder && isVersionFile(entry.name),
  );
  return Promise.all(
    files.map(async (file) => {
      const text = await readFile(join(file.parentPath, file.name), "utf8");
      const fingerprint = JSON.parse(text) as Fingerprint;
      return { folder: file.parentPath.slice(folder.length + 1), fingerprint };
    }),
  );
}

/** The file of a version of an API, relative to the repository. */
export const versionFile = (name: string, version: string, extension: "json" | "wasm") =>
  `${API_FOLDER}/${name}/${lineOf(version)}/${version}.${extension}`;

export async function writeFingerprint(name: string, fingerprint: Fingerprint): Promise<string> {
  const file = versionFile(name, fingerprint.version, "json");
  await mkdir(dirname(join(REPOSITORY_ROOT, file)), { recursive: true });
  await writeFile(join(REPOSITORY_ROOT, file), `${JSON.stringify(fingerprint, null, 2)}\n`);
  return file;
}

export const deleteFingerprint = (name: string, version: string) =>
  rm(join(REPOSITORY_ROOT, versionFile(name, version, "json")));
