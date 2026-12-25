import { existsSync } from "node:fs";
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { REPOSITORY } from "./target.ts";

/** Adds a plugin of fdash to the built-in ones, as its release has it. `pnpm test:conformance` built it. */
export async function addBuiltinPlugin(plugins: string, id: string): Promise<void> {
  const from = join(REPOSITORY, "plugins", id);
  if (!existsSync(join(from, "dist")))
    throw new Error(`plugins/${id} is not built: run the cases with pnpm test:conformance`);
  for (const part of ["manifest.json", "dist", "icons"])
    if (existsSync(join(from, part)))
      await cp(join(from, part), join(plugins, id, part), { recursive: true });
}
