// `pnpm test:e2e:parallel [playwright arguments]`: the web end-to-end suite in several parts side by
// side, each a Playwright shard with its own server, port and folders (`e2e/fixtures/run-folders.ts`),
// because the specs of one run share a server and must not overlap. Everything is built once first.
// `FDASH_E2E_PARTS` sets the number of parts; otherwise half the hardware threads, 1 to 6 (at 8 a
// job's processes started too slowly now and then on 16 threads).
// `FDASH_E2E_CORE=node` runs it against the Node core instead of the Rust one.
// Exit code 0 only when every part passed; each part's full output is in `.test-tmp/e2e/<port>.log`.
import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { SERVER_CORE } from "../../e2e/fixtures/server-core.ts";
import { pnpmCommand } from "./pnpm-command.mjs";

const FIRST_PORT = 18101;
const root = fileURLToPath(new URL("../..", import.meta.url));
const [pnpm, ...pnpmArgs] = pnpmCommand();
// biome-ignore lint/suspicious/noUndeclaredEnvVars: how many parts run never changes a result.
const wanted = process.env.FDASH_E2E_PARTS;
const parts = Number(wanted ?? Math.min(6, Math.max(1, Math.floor(availableParallelism() / 2))));
if (!Number.isInteger(parts) || parts < 1)
  throw new Error(`FDASH_E2E_PARTS must be a whole number from 1, got '${wanted}'`);

const started = Date.now();
const built = spawnSync(pnpm, [...pnpmArgs, "run", "--silent", "build:e2e"], { cwd: root, stdio: "inherit" });
if (built.status !== 0) process.exit(1);
if (SERVER_CORE.build !== undefined) {
  const { status } = spawnSync(SERVER_CORE.build, { cwd: root, stdio: "inherit", shell: true });
  if (status !== 0) process.exit(1);
}
const logs = join(root, ".test-tmp", "e2e");
mkdirSync(logs, { recursive: true });

function runPart(index) {
  const port = FIRST_PORT + index;
  const log = createWriteStream(join(logs, `${port}.log`));
  const child = spawn(
    pnpm,
    [...pnpmArgs, "exec", "playwright", "test", `--shard=${index + 1}/${parts}`, ...process.argv.slice(2)],
    {
      cwd: root,
      env: {
        ...process.env,
        FDASH_E2E_PORT: String(port),
        FDASH_E2E_BUILT: "1",
        // Playwright's cache of compiled specs: on Windows parts writing one cache lock each other out.
        PWTEST_CACHE_DIR: join(root, ".test-tmp", "playwright-cache", String(port)),
      },
    },
  );
  let text = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => {
      text += chunk;
      log.write(chunk);
    });
  }
  return new Promise((resolve) => {
    child.on("error", (error) => {
      text += error.message;
    });
    child.on("close", (code) => {
      log.end();
      const plain = stripVTControlCharacters(text);
      // From the first failure's details on: the list reporter prints them after all results.
      const failures = code === 0 ? "" : plain.slice(Math.max(0, plain.search(/^ {2}1\) /m)));
      const totals = plain.match(/^ +\d+ (?:passed|failed|flaky|skipped|did not run|interrupted).*$/gm) ?? [];
      process.stdout.write(
        `part ${index + 1}/${parts}: ${totals.map((line) => line.trim()).join(", ")}\n${failures}`,
      );
      resolve(code === 0);
    });
  });
}

const passed = await Promise.all(Array.from({ length: parts }, (_, index) => runPart(index)));
const seconds = ((Date.now() - started) / 1000).toFixed(0);
process.stdout.write(`\n${passed.filter(Boolean).length} of ${parts} parts passed in ${seconds} s\n`);
process.exitCode = passed.every(Boolean) ? 0 : 1;
