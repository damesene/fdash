// Memory cost of a plugin host process (ADR-0003: one Node process per plugin; m5-plan item 23).
//
// Starts the core (its debug build, made first) with minimal plugins as built-in ones, so their hosts run
// as in use: the built host `apps/plugin-host/dist/main.js` under the Node permission model. The built-in
// plugins checksum and archive-zip are measured too when they are built (`plugins/<id>/dist/server.js`).
// After one command of each plugin it reads each host's memory from /proc (Linux only): RSS, PSS (shared
// pages split between the processes that map them, so the sum over hosts is what they cost together) and
// the private part (USS).
//
// Usage: node tooling/startup/measure-plugin-host-memory.mjs [hosts]   (after `tsc -b`)
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { repositoryServer } from "../dev/src/repository-core.ts";
import { stageBuiltinPlugins } from "../docker/stage-plugins.mjs";
import { buildDebug } from "../rust/cargo.mjs";

const repo = resolve(".");
const hosts = Number(process.argv[2] ?? 4);
const port = 18089;
const workDir = join(repo, ".test-tmp/plugin-host-memory");
const pluginsDir = join(workDir, "plugins");
if (process.platform !== "linux") {
  console.error("The memory of a process is read from /proc, which only Linux has.");
  process.exit(2);
}
if (!existsSync(join(repo, "apps/plugin-host/dist/main.js"))) {
  console.error("The plugin host is not built: run pnpm run typecheck first.");
  process.exit(2);
}
if (!(await buildDebug(repo))) process.exit(1);

/** The smallest plugin: answers the handshake and one command with its process id. */
const MINIMAL = `export default {
  create() {
    return {
      lifecycle: { hello: () => ({ apiVersion: "0.6.0", requires: ["commands"], uses: [] }), activate() {}, deactivate() {} },
      commands: { invoke: () => ({ tag: "showMessage", val: { level: "info", text: String(process.pid) } }) },
    };
  },
};
`;

function memoryOf(pid) {
  const rollup = readFileSync(`/proc/${pid}/smaps_rollup`, "utf8");
  const kib = (name) => Number(new RegExp(`^${name}:\\s+(\\d+) kB`, "m").exec(rollup)?.[1] ?? Number.NaN);
  return {
    rss: kib("Rss"),
    pss: kib("Pss"),
    uss: kib("Private_Clean") + kib("Private_Dirty"),
  };
}

/** The process id of a host: the child of the server with its plugin id. */
function hostPid(server, pluginId) {
  // A child is listed at the thread that started it, which is any of the core's.
  const children = readdirSync(`/proc/${server}/task`).flatMap((thread) =>
    readFileSync(`/proc/${server}/task/${thread}/children`, "utf8").split(" "),
  );
  for (const pid of children.map((entry) => entry.trim()).filter((entry) => entry !== "")) {
    const args = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
    if (args.includes(`--fdash-plugin=${pluginId}`)) return Number(pid);
  }
  throw new Error(`no host process for ${pluginId}`);
}

rmSync(workDir, { recursive: true, force: true });
mkdirSync(join(workDir, "media"), { recursive: true });
const commands = [];
for (let index = 0; index < hosts; index += 1) {
  const id = `minimal-${index}`;
  const command = `${id}.ping`;
  const manifest = {
    ...{ id, name: id, version: "1.0.0", api: "^0.6.0", entry: { server: "server.js" } },
    permissions: { fs: "none", network: [] },
    contributes: { commands: [{ id: command, title: "Ping", placements: ["palette"] }] },
  };
  mkdirSync(join(pluginsDir, id), { recursive: true });
  writeFileSync(join(pluginsDir, id, "server.js"), MINIMAL);
  writeFileSync(join(pluginsDir, id, "manifest.json"), JSON.stringify(manifest));
  commands.push({ id, command });
}
stageBuiltinPlugins(repo, workDir);
for (const id of ["checksum", "archive-zip"]) {
  if (!existsSync(join(pluginsDir, id, "dist/server.js"))) continue;
  const manifest = JSON.parse(readFileSync(join(pluginsDir, id, "manifest.json"), "utf8"));
  commands.push({ id, command: manifest.contributes.commands[0].id });
}

const start = repositoryServer(repo);
const server = spawn(start.command[0], start.command.slice(1), {
  stdio: ["ignore", "ignore", "inherit"],
  env: {
    ...process.env,
    ...start.env,
    FDASH_CONFIG: join(workDir, "config/fdash.toml"),
    FDASH_BUILTIN_PLUGINS_DIR: pluginsDir,
    FDASH_ROOTS: `media=${join(workDir, "media")}`,
    FDASH_HOST: "127.0.0.1",
    FDASH_PORT: String(port),
    FDASH_LOG_LEVEL: "warn",
  },
});
const ended = once(server, "exit");
const base = `http://127.0.0.1:${port}/api/v1`;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const rows = [];
try {
  const deadline = Date.now() + 30_000;
  while (!(await fetch(`${base}/health`).catch(() => undefined))?.ok) {
    if (server.exitCode !== null || Date.now() > deadline) throw new Error("the core did not start");
    await sleep(20);
  }
  for (const { id, command } of commands) {
    const response = await fetch(`${base}/plugins/${id}/commands/${command}`, {
      method: "POST",
      headers: { "x-fdash": "1", "content-type": "application/json" },
      body: JSON.stringify({ selection: [], layout: "dual", pointer: "fine" }),
    });
    if (!response.ok) throw new Error(`${command}: ${response.status} ${await response.text()}`);
  }
  // Let start-up garbage settle, as an idle host would.
  await sleep(2_000);
  for (const { id } of commands) rows.push({ plugin: id, ...memoryOf(hostPid(server.pid, id)) });
} finally {
  server.kill("SIGTERM");
  await ended;
  rmSync(workDir, { recursive: true, force: true });
}

const mib = (kib) => (kib / 1024).toFixed(1);
console.log(`Node ${process.version}, ${rows.length} plugin hosts (MiB)\n`);
console.log("| Plugin | RSS | PSS | USS |\n| --- | --- | --- | --- |");
for (const row of rows)
  console.log(`| ${row.plugin} | ${mib(row.rss)} | ${mib(row.pss)} | ${mib(row.uss)} |`);
const minimal = rows.filter((row) => row.plugin.startsWith("minimal-"));
const average = (key) => minimal.reduce((sum, row) => sum + row[key], 0) / minimal.length;
console.log(
  `\nMinimal plugin, average of ${minimal.length}: RSS ${mib(average("rss"))}, PSS ${mib(average("pss"))}, USS ${mib(average("uss"))}`,
);
