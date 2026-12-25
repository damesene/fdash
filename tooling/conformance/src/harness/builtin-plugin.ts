import { existsSync } from "node:fs";
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { REPOSITORY } from "./target.ts";

/** Names the plugins that `pnpm test:conformance` built before the cases, with a space between them. */
export const BUILT_VARIABLE = "FDASH_CONFORMANCE_PLUGINS";

/** The plugins of fdash that some of these files start: `builtin-<id>.conformance.ts` starts the plugin `<id>`. */
export function builtinPlugins(files: string): readonly string[] {
  const names = files.matchAll(/\bbuiltin-([a-z0-9-]+)\.conformance\.ts\b/g);
  return [...new Set([...names].flatMap(([, id]) => id ?? []))];
}

/**
 * Adds a plugin of fdash to the built-in ones, as its release has it. Only one that this run built: what lies in
 * `dist` otherwise may be of older sources.
 */
export async function addBuiltinPlugin(plugins: string, id: string): Promise<void> {
  if (!(process.env[BUILT_VARIABLE] ?? "").split(" ").includes(id))
    throw new Error(
      `plugins/${id} was not built for this run: use pnpm test:conformance, with the case in builtin-${id}.conformance.ts`,
    );
  const from = join(REPOSITORY, "plugins", id);
  for (const part of ["manifest.json", "dist", "icons"])
    if (existsSync(join(from, part)))
      await cp(join(from, part), join(plugins, id, part), { recursive: true });
}
