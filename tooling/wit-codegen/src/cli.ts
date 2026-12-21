import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { generatePluginRuntime } from "./generate.ts";
import { REPOSITORY_ROOT, readWitSources } from "./repository.ts";

/**
 * `pnpm gen:plugin-runtime`: regenerates the plugin runtime TypeScript types, zod schemas and SDK
 * re-exports from `packages/contracts/wit` and formats them with Biome. Pure Node (no Rust).
 */
const files = generatePluginRuntime(await readWitSources());
for (const file of files) {
  const path = join(REPOSITORY_ROOT, file.path);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, file.content);
}
const paths = files.map((file) => file.path);
await promisify(execFile)("pnpm", ["exec", "biome", "check", "--write", ...paths], { cwd: REPOSITORY_ROOT });
console.log(`Generated ${paths.length} files:\n${paths.join("\n")}`);
