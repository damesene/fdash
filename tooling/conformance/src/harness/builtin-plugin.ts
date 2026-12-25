import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { REPOSITORY } from "./target.ts";

/** The two forms of a plugin in Rust: the one fdash ships, and the one before, kept until both are measured (ADR-0042). */
const FORMS = {
  Rust: { build: "build-plugins.mjs", folder: "plugins" },
  JavaScript: { build: "build-javascript.mjs", folder: "node_modules/.cache/fdash-plugins/javascript" },
};
export const PLUGIN_FORMS = ["Rust", "JavaScript"] as const;

/** Builds a plugin of fdash and adds it to the built-in ones, as its release has it. */
export async function addBuiltinPlugin(
  plugins: string,
  id: string,
  form: (typeof PLUGIN_FORMS)[number],
): Promise<void> {
  const { build, folder } = FORMS[form];
  const script = join(REPOSITORY, "tooling/rust-plugins", build);
  await promisify(execFile)(process.execPath, [script, id], { maxBuffer: 16 << 20 });
  for (const part of ["manifest.json", "dist", "icons"]) {
    const from = join(REPOSITORY, folder, id, part);
    if (existsSync(from)) await cp(from, join(plugins, id, part), { recursive: true });
  }
}
