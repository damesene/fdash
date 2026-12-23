import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The licence texts of the npm packages bundled into the runtime, at the root of a staged tree. */
export const BUNDLED_LICENCES_FILE = "THIRD-PARTY-LICENSES.md";

const LICENCE_FILE = /^(licen[cs]e|copying|notice)(-\w+)?(\.(md|markdown|txt))?$/i;

/**
 * Texts for packages that name their licence but ship no text, as `<name>-<version>.txt`: a new
 * version fails the staging until somebody has looked at its licence.
 */
const KEPT_TEXTS = fileURLToPath(new URL("../third-party/", import.meta.url));

interface Manifest {
  readonly name: string;
  readonly version: string;
  readonly license?: string;
}

/**
 * One Markdown file with the name, version, licence and licence texts of the npm packages in
 * `folders`, in the shape of the web bundle's (`## <name> - <version> (<licence>)`). Bundling a
 * package drops its folder and with it the licence file its terms ask to ship, so a package without
 * a licence name or text is an error here, never a gap in what ships.
 */
export async function bundledLicences(folders: Iterable<string>): Promise<string> {
  const packages = new Map<string, string>();
  const problems: string[] = [];
  for (const folder of folders) {
    const manifest = JSON.parse(await readFile(join(folder, "package.json"), "utf8")) as Manifest;
    const names = (await readdir(folder)).filter((name) => LICENCE_FILE.test(name)).sort();
    const texts = await Promise.all(names.map((name) => readFile(join(folder, name), "utf8")));
    if (texts.length === 0) {
      const kept = join(KEPT_TEXTS, `${manifest.name.replace("/", "+")}-${manifest.version}.txt`);
      const text = await readFile(kept, "utf8").catch(() => undefined);
      if (text !== undefined) texts.push(text);
    }
    const id = `${manifest.name} - ${manifest.version}`;
    if (manifest.license === undefined || texts.length === 0) {
      problems.push(`${id} has no ${manifest.license === undefined ? "licence name" : "licence text"}`);
      continue;
    }
    packages.set(id, `## ${id} (${manifest.license})\n\n${texts.map((text) => text.trim()).join("\n\n")}\n`);
  }
  if (problems.length > 0) throw new Error(`Bundled packages without a licence:\n${problems.join("\n")}`);
  const sections = [...packages].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, section]) => section);
  return [
    "# Licenses of the bundled packages\n",
    "The server, the desktop app, the worker and the plugin host (`apps/*/dist`) contain these packages.\n",
    ...sections,
  ].join("\n");
}
