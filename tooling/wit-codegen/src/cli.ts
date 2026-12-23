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
// Started through Node, not through pnpm, whose command on Windows is a script `execFile` cannot start.
const biome = join(REPOSITORY_ROOT, "node_modules", "@biomejs", "biome", "bin", "biome");
await promisify(execFile)(process.execPath, [biome, "check", "--write", ...paths], { cwd: REPOSITORY_ROOT });
console.log(`Generated ${paths.length} files:\n${paths.join("\n")}`);
