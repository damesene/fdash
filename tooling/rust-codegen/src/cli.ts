import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { generateAll, generatedFiles, VALUES_PER_SCHEMA } from "./generate-all.ts";
import { REPOSITORY_ROOT } from "./sources.ts";

/**
 * `pnpm gen:rust-contracts [values per schema]`: writes the Rust types, tables and test vectors. Pure
 * Node, no Rust. More values than usual are for a thorough run of the vector test, not to commit.
 */
const files = await generateAll(Number(process.argv[2] ?? VALUES_PER_SCHEMA));
for (const path of await generatedFiles()) await rm(join(REPOSITORY_ROOT, path));
for (const { path, content } of files) {
  const target = join(REPOSITORY_ROOT, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content);
}
console.log(`Generated ${files.length} files`);
