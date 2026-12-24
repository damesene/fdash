import { execFile } from "node:child_process";
import { cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { REPOSITORY } from "./target.ts";

/** Without the settings that the pnpm running this suite passes down. */
const environment = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.toLowerCase().startsWith("npm_config_")),
);

/** On Windows the command `pnpm` is a script `execFile` cannot start, so there it is the pnpm running this suite. */
function pnpmCommand(): readonly [string, ...string[]] {
  const running = process.env.npm_execpath;
  if (process.platform !== "win32" || running === undefined) return ["pnpm"];
  return /\.[cm]?js$/.test(running) ? [process.execPath, running] : [running];
}

async function pnpm(cwd: string, ...args: readonly string[]): Promise<void> {
  const [program, ...leading] = pnpmCommand();
  try {
    await promisify(execFile)(program, [...leading, ...args], {
      cwd,
      env: environment,
      maxBuffer: 16 << 20,
    });
  } catch (error) {
    const { stdout = "", stderr = "", message } = error as Error & { stdout?: string; stderr?: string };
    throw new Error(`pnpm ${args.join(" ")} failed in ${cwd}: ${message}\n${stdout}\n${stderr}`);
  }
}

/** The version a package of the repository will be published as. */
async function versionOf(name: string): Promise<string> {
  const manifest = await readFile(join(REPOSITORY, "packages", name, "package.json"), "utf8");
  return (JSON.parse(manifest) as { version: string }).version;
}

/** The author's project with its package, and the SDK as it was installed there. */
export interface BuiltTemplate {
  readonly packageFile: string;
  readonly sdk: string;
}

/**
 * Does with the plugin template what an author does: copies it out of the repository, installs the SDK as it
 * would be published (`pnpm pack`; nothing leaves the machine), checks the types, runs its test, builds and
 * packs it. Other packages come from pnpm's store, or from the registry when the store has none.
 */
export async function buildTemplate(folder: string): Promise<BuiltTemplate> {
  // With "/" on every system: the paths go into JSON and YAML.
  const packs = join(folder, "packs").replaceAll("\\", "/");
  const tarballs: Record<string, string> = {};
  for (const name of ["contracts", "plugin-sdk"]) {
    await pnpm(join(REPOSITORY, "packages", name), "pack", "--pack-destination", packs);
    tarballs[name] = `file:${packs}/fdash-app-${name}-${await versionOf(name)}.tgz`;
  }
  const project = join(folder, "word-count");
  await cp(join(REPOSITORY, "templates/plugin"), project, {
    recursive: true,
    filter: (source) => !/[\\/](node_modules|dist)$|\.fdash-plugin$/.test(source),
  });
  const file = join(project, "package.json");
  const manifest = JSON.parse(await readFile(file, "utf8")) as { devDependencies: object };
  const devDependencies = { ...manifest.devDependencies, "@fdash-app/plugin-sdk": tarballs["plugin-sdk"] };
  await writeFile(file, JSON.stringify({ ...manifest, devDependencies }, null, 2));
  // Makes it a workspace of its own; the SDK gets the contracts, which are not published yet, as a file too.
  const overrides = `overrides:\n  "@fdash-app/contracts": "${tarballs.contracts}"\n`;
  await writeFile(join(project, "pnpm-workspace.yaml"), `packages: []\n${overrides}`);
  await pnpm(project, "install", "--prefer-offline");
  await pnpm(project, "run", "typecheck");
  await pnpm(project, "exec", "vitest", "run", "--maxWorkers=1");
  await pnpm(project, "run", "build");
  await pnpm(project, "run", "package");
  const { version } = JSON.parse(await readFile(join(project, "manifest.json"), "utf8")) as {
    version: string;
  };
  return {
    packageFile: join(project, `word-count-${version}.fdash-plugin`),
    sdk: join(project, "node_modules/@fdash-app/plugin-sdk"),
  };
}
