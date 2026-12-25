import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { REPOSITORY_ROOT, WIT_DIR } from "@fdash-app/wit-codegen";

const PLUGIN = "tooling/wasm-test-plugin";
/** The WebAssembly test plugin. */
export const CURRENT = `${PLUGIN}/plugin.wasm`;
const SEAL = `${CURRENT}.json`;

/** The component and the files it was built from, each as its SHA-256. `build.sh` writes it. */
export interface ComponentSeal {
  readonly component: string;
  readonly inputs: Readonly<Record<string, string>>;
}

const hashOf = (content: string | Uint8Array) => createHash("sha256").update(content).digest("hex");

/** The seal of the component as it is, with the inputs as they are. */
async function currentSeal(root = REPOSITORY_ROOT): Promise<ComponentSeal> {
  const files = [`${PLUGIN}/Cargo.toml`, `${PLUGIN}/Cargo.lock`];
  for (const folder of [WIT_DIR, `${PLUGIN}/src`])
    for (const name of await readdir(join(root, folder), { recursive: true }))
      if (/\.(?:wit|rs)$/.test(name)) files.push(`${folder}/${name.replaceAll("\\", "/")}`);
  const inputs = files.sort().map(async (file) => {
    const text = await readFile(join(root, file), "utf8");
    // The same however git writes the ends of lines.
    return [file, hashOf(text.replaceAll("\r\n", "\n"))];
  });
  return {
    component: hashOf(await readFile(join(root, CURRENT))),
    inputs: Object.fromEntries(await Promise.all(inputs)) as Record<string, string>,
  };
}

/** Why the component is not the one that its sources make; `sealed` is what `build.sh` wrote. */
export function sealProblem(sealed: ComponentSeal | undefined, now: ComponentSeal): string | undefined {
  if (sealed === undefined) return "has no seal";
  if (sealed.component !== now.component) return "is another file than the one that was sealed";
  const files = new Set([...Object.keys(sealed.inputs), ...Object.keys(now.inputs)]);
  const changed = [...files].filter((file) => sealed.inputs[file] !== now.inputs[file]);
  return changed.length === 0 ? undefined : `was built before a change of ${changed.join(", ")}`;
}

/** {@link sealProblem} of the committed component. */
export async function currentSealProblem(root = REPOSITORY_ROOT): Promise<string | undefined> {
  const text = await readFile(join(root, SEAL), "utf8").catch(() => undefined);
  const sealed = text === undefined ? undefined : (JSON.parse(text) as ComponentSeal);
  return sealProblem(sealed, await currentSeal(root));
}

export async function writeSeal(root = REPOSITORY_ROOT): Promise<void> {
  await writeFile(join(root, SEAL), `${JSON.stringify(await currentSeal(root), null, 2)}\n`);
}
