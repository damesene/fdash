import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { GENERATED_FOLDERS, generateAll, VALUES_PER_SCHEMA } from "./generate-all.ts";
import { REPOSITORY_ROOT } from "./sources.ts";

/**
 * `pnpm gen:rust-contracts [values per schema] [seed of the domain vectors]`: writes the Rust types, tables and test vectors. Pure
 * Node, no Rust. More values than usual are for a thorough run of the vector test, not to commit.
 */
const files = await generateAll(Number(process.argv[2] ?? VALUES_PER_SCHEMA), process.argv[3]);
for (const folder of GENERATED_FOLDERS)
  await rm(join(REPOSITORY_ROOT, folder), { recursive: true, force: true });
for (const { path, content } of files) {
  const target = join(REPOSITORY_ROOT, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content);
}
console.log(`Generated ${files.length} files`);
