// What the jobs `core-linux` and `core-windows` build for all others (`.github/actions/build-core`): the debug build of
// the core, the worker with bad disks and the plugins in Rust with the parts that only tests call. Everything goes into
// one archive, which keeps the files executable: `node tooling/conformance/src/build-core.ts <archive>`. It runs before
// `pnpm install`, so it imports no package.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { text } from "node:stream/consumers";
import { buildDebug, debugExecutable } from "../../rust/cargo.mjs";
import { buildWithFaults, faultExecutable } from "./rust-executables.ts";

const REPOSITORY = join(import.meta.dirname, "../../..");
const COMPONENTS = "node_modules/.cache/fdash-plugins/components";

/** Builds the plugins and answers what was said and whether it worked. Beside the core, so its lines come later. */
async function buildPlugins(): Promise<{ readonly said: string; readonly built: boolean }> {
  const script = "tooling/rust-plugins/build-plugins.mjs";
  const child = spawn(process.execPath, [script, "--fetch-clang", "--testing"], {
    cwd: REPOSITORY,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const ended = once(child, "close");
  const [out, errors] = await Promise.all([text(child.stdout), text(child.stderr)]);
  const [code] = (await ended) as [number | null];
  return { said: `${out}${errors}`, built: code === 0 };
}

async function pack(archive: string): Promise<boolean> {
  await mkdir(dirname(archive), { recursive: true });
  const executables = [debugExecutable(REPOSITORY), faultExecutable(REPOSITORY)];
  // With "/" and without a drive, which some builds of tar take for the name of a computer.
  const files = executables.map((file) => relative(REPOSITORY, file).replaceAll("\\", "/"));
  const tar = spawn("tar", ["-cf", archive, ...files, COMPONENTS], { cwd: REPOSITORY, stdio: "inherit" });
  const [code] = (await once(tar, "close")) as [number | null];
  return code === 0;
}

const [archive] = process.argv.slice(2);
if (archive === undefined) throw new Error("Usage: node tooling/conformance/src/build-core.ts <archive>");
const plugins = buildPlugins();
const core = (await buildDebug(REPOSITORY)) && (await buildWithFaults(REPOSITORY));
const { said, built } = await plugins;
console.log(said);
process.exitCode = core && built && (await pack(archive)) ? 0 : 1;
