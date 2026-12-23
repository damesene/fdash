// `pnpm lint:eslint`: the type-aware ESLint rules over the whole repository, in two processes side
// by side. typescript-eslint's project service keeps the TypeScript program of every project it has
// opened until the process ends (29 programs, about 3 GB of live heap for the whole repository, the
// limit below), so one process grows with the repository. Two processes each hold only their own
// projects and finish sooner (docs/testing.md "Type-aware lint").
//
// The second part is everything the first does not name, so a new folder is always linted.
// Extra arguments go to both (`pnpm lint:eslint --fix`).
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Folders of the first process: the web side with the contracts its types come from. */
const WEB_SIDE = ["apps/web", "e2e", "packages/contracts", "packages/ui-kit", "packages/web-core", "plugins"];
/** Per process. A part that reaches it needs another split, not a higher limit. */
const MAX_HEAP_MEGABYTES = 3072;

const root = fileURLToPath(new URL("../..", import.meta.url));
const eslint = fileURLToPath(new URL("../../node_modules/eslint/bin/eslint.js", import.meta.url));
const extra = process.argv.slice(2);

function lint(args) {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [`--max-old-space-size=${MAX_HEAP_MEGABYTES}`, eslint, "--max-warnings=0", ...extra, ...args],
      { cwd: root, stdio: "inherit" },
    );
    child.on("error", (error) => {
      process.stderr.write(`${error.message}\n`);
      resolve(false);
    });
    child.on("close", (code) => resolve(code === 0));
  });
}

const passed = await Promise.all([
  lint(WEB_SIDE),
  lint([".", ...WEB_SIDE.flatMap((folder) => ["--ignore-pattern", `${folder}/**`])]),
]);
process.exitCode = passed.every(Boolean) ? 0 : 1;
