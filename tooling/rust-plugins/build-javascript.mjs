// The JavaScript form of a built-in plugin that ships in Rust, as a package of its own beside the repository's
// plugins: `node_modules/.cache/fdash-plugins/javascript/<id>`. It stays until both forms are measured (ADR-0042,
// docs/benchmarks.md "Plugins as WebAssembly") and goes with the plugin's `src/server.ts` after that.
//   node build-javascript.mjs [plugin...]
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { javascriptFolder, repo, shipped, workspace } from "./plugins.mjs";

/** Optional capabilities that only the JavaScript form uses. */
const USES = { renditions: ["wasm.threads", "log"] };

const ids = process.argv.length > 2 ? process.argv.slice(2) : shipped();
for (const id of ids) {
  const plugin = join(workspace, id);
  const target = javascriptFolder(id);
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  // Through Node, not pnpm, whose command on Windows is a script `execFile` cannot start.
  const vite = join(repo, "node_modules/vite/bin/vite.js");
  execFileSync(process.execPath, [vite, "build", "--outDir", join(target, "dist")], {
    cwd: plugin,
    stdio: "inherit",
  });
  const manifest = JSON.parse(readFileSync(join(plugin, "manifest.json"), "utf8"));
  const asJavaScript = {
    ...manifest,
    entry: { ...manifest.entry, server: "dist/server.js", runtime: "js" },
    capabilities: { ...manifest.capabilities, uses: USES[id] ?? manifest.capabilities.uses },
  };
  writeFileSync(join(target, "manifest.json"), `${JSON.stringify(asJavaScript, null, 2)}\n`);
  for (const part of ["package.json", "icons"])
    if (existsSync(join(plugin, part))) cpSync(join(plugin, part), join(target, part), { recursive: true });
}
