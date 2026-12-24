import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { buildDebug, debugExecutable } from "../../rust/cargo.mjs";
import { ExecutableCopies } from "./executable-copies.ts";
import { type CoreKind, repositoryServer, type ServerStart } from "./repository-core.ts";
import type { SourceFolder } from "./watch-sources.ts";

/** How `pnpm dev` builds one core and starts what it built. */
export interface CoreBuilds {
  readonly sources: readonly SourceFolder[];
  build(): Promise<boolean>;
  /** The server of the last good build. */
  server(): ServerStart;
}

const typescript = (path: string): SourceFolder => ({
  path: join(path, "src"),
  recursive: true,
  files: /\.ts$/,
});
const CARGO_FILES = /^Cargo\.(?:toml|lock)$/;

export function coreBuilds(kind: CoreKind, repo: string, signal: AbortSignal): CoreBuilds {
  const folders = (...paths: string[]) => paths.map((path) => typescript(join(repo, path)));
  const host = folders("apps/plugin-host", "packages/adapters-node", "packages/contracts");
  if (kind === "node") {
    const server = folders("apps/server", "apps/worker", "packages/application", "packages/core-api");
    const rest = folders("packages/domain", "packages/job-runtime");
    return {
      sources: [...host, ...server, ...rest],
      // The server runs from its sources, its workers and plugin hosts are the built ones.
      build: () => compile(repo, ["apps/worker", "apps/plugin-host"], signal),
      server: () => repositoryServer(kind, repo),
    };
  }
  const copies = new ExecutableCopies(join(repo, "rust/target/dev"));
  return {
    sources: [
      ...host,
      { path: join(repo, "rust/crates"), recursive: true, files: /\.(?:rs|toml|json|sql|html)$/ },
      { path: join(repo, "rust"), recursive: false, files: CARGO_FILES },
    ],
    async build() {
      const built =
        (await compile(repo, ["apps/plugin-host"], signal)) &&
        // A changed Cargo.toml changes the lock file, as with any `cargo build` by hand.
        (await buildDebug(repo, { locked: false, signal }));
      if (built) await copies.take(debugExecutable(repo));
      return built;
    },
    server: () => repositoryServer(kind, repo, copies.latest),
  };
}

async function compile(repo: string, projects: readonly string[], signal: AbortSignal): Promise<boolean> {
  const tsc = join(repo, "node_modules/typescript/bin/tsc");
  const child = spawn(process.execPath, [tsc, "-b", ...projects], { cwd: repo, stdio: "inherit" });
  const end = () => child.kill();
  signal.addEventListener("abort", end, { once: true });
  const [code] = (await once(child, "exit")) as [number | null];
  signal.removeEventListener("abort", end);
  return code === 0;
}
