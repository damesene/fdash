import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { TargetSpec } from "./core-target.ts";
import type { BenchResult, PluginForms } from "./result-schema.ts";

/** What the manifests of the built-in plugins of a core say it runs; undefined when nobody knows where they are. */
export async function pluginForms(target: TargetSpec): Promise<PluginForms | undefined> {
  if (target.kind !== "start") return undefined;
  const folder = target.extraEnv.FDASH_BUILTIN_PLUGINS_DIR ?? join(target.cwd, "plugins");
  const forms: Record<string, PluginForms[string]> = {};
  for (const id of await readdir(folder).catch(() => [])) {
    const manifest = await readFile(join(folder, id, "manifest.json"), "utf8").catch(() => undefined);
    if (manifest === undefined) continue;
    const { entry } = JSON.parse(manifest) as { entry?: { server?: string; runtime?: string } };
    if (entry?.server !== undefined) forms[id] = entry.runtime === "wasm" ? "wasm" : "javascript";
  }
  return Object.keys(forms).length === 0 ? undefined : forms;
}

const NAMES = { javascript: "JavaScript", wasm: "WebAssembly" } as const;

/** The forms in words: `checksum in WebAssembly; archive-zip, renditions in JavaScript`. */
export function formsText({ plugins }: BenchResult["core"]): string {
  if (plugins === undefined) return "plugins whose form the result does not name";
  const named = (["wasm", "javascript"] as const).flatMap((form) => {
    const ids = Object.keys(plugins).filter((id) => plugins[id] === form);
    return ids.length === 0 ? [] : [`${ids.join(", ")} in ${NAMES[form]}`];
  });
  return named.join("; ");
}
