import { execFile } from "node:child_process";
import { join } from "node:path";
import { parseArgs, promisify } from "node:util";
import { REPOSITORY_ROOT } from "@fdash-app/wit-codegen";
import { deleteFingerprint, readApis, readFingerprints, writeFingerprint } from "./stored-fingerprints.ts";
import { type Update, updateOf } from "./update.ts";

/**
 * `pnpm api:update`: writes the fingerprints of the plugin API and the HTTP API (docs/testing.md "Fingerprints of
 * the APIs"). `--release v0.9.0` also marks them as part of that release, after which they never change.
 */
const USAGE = "Usage: pnpm api:update [--release <tag>]";

async function main(argv: string[]): Promise<void> {
  const { release } = parseArgs({ args: argv, options: { release: { type: "string" } } }).values;
  if (release !== undefined && !/^(?:desktop-)?v\d+\.\d+\.\d+/.test(release))
    throw new Error(`'${release}' is no release tag\n${USAGE}`);
  // Both first: a refusal leaves everything as it was.
  const updates: [string, Update][] = [];
  for (const [name, api] of Object.entries(await readApis()))
    updates.push([name, updateOf(api, await readFingerprints(name), release)]);
  const written: string[] = [];
  for (const [name, { remove, write }] of updates) {
    for (const version of remove) await deleteFingerprint(name, version);
    if (write !== undefined) written.push(await writeFingerprint(name, write));
  }
  if (written.length > 0) {
    // Started through Node: the command of pnpm is a script on Windows, which `execFile` cannot start.
    const biome = join(REPOSITORY_ROOT, "node_modules", "@biomejs", "biome", "bin", "biome");
    await promisify(execFile)(process.execPath, [biome, "format", "--write", ...written], {
      cwd: REPOSITORY_ROOT,
    });
  }
  process.stdout.write(`${written.length === 0 ? "Nothing to write" : written.join("\n")}\n`);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
