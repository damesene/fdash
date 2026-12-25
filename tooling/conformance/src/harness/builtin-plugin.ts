import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { REPOSITORY } from "./target.ts";

/** Builds a plugin of fdash and adds it to the built-in ones, as its release has it. */
export async function addBuiltinPlugin(plugins: string, id: string): Promise<void> {
  const script = join(REPOSITORY, "tooling/rust-plugins/build-plugins.mjs");
  await promisify(execFile)(process.execPath, [script, id], { maxBuffer: 16 << 20 });
  for (const part of ["manifest.json", "dist", "icons"]) {
    const from = join(REPOSITORY, "plugins", id, part);
    if (existsSync(from)) await cp(from, join(plugins, id, part), { recursive: true });
  }
}
