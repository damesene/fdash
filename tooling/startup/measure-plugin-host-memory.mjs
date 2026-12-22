// Memory cost of a plugin host process (ADR-0003: one Node process per plugin; m5-plan item 23).
//
// Starts plugin hosts as the server does (`ForkPluginHostPool` through the server's wiring, the
// built host `apps/plugin-host/dist/main.js` under the Node permission model, no source
// conditions), each for a minimal plugin, and one more for every built-in plugin whose bundle is
// built (`plugins/<id>/dist/server.js`). After the handshake and one command call it reads each
// host's memory from /proc (Linux only): RSS, PSS (shared pages split between the processes that
// map them, so the sum over hosts is what they cost together) and the private part (USS).
//
// Usage: node tooling/startup/measure-plugin-host-memory.mjs [hosts]   (after `tsc -b`)
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const repo = resolve(".");
const hosts = Number(process.argv[2] ?? 4);
const workDir = join(repo, ".test-tmp/plugin-host-memory");
const built = (path) => {
  const file = join(repo, path);
  if (!existsSync(file)) {
    console.error(`${file} is missing: build first (pnpm run typecheck).`);
    process.exit(2);
  }
  return pathToFileURL(file).href;
};
const { nodePluginDependencies } = await import(built("apps/server/dist/plugins/plugin-dependencies.js"));
const { PluginStore } = await import(built("packages/application/dist/index.js"));
const { InMemoryPluginKvStore, InMemoryPluginSettingsRepository, RecordingLogger } = await import(
  built("packages/application/dist/testing/index.js")
);
const hostEntry = join(repo, "apps/plugin-host/dist/main.js");

/** The smallest plugin: answers the handshake and one command with its process id. */
const MINIMAL = `export default {
  create() {
    return {
      lifecycle: { hello: () => ({ sdkVersion: "0.4.0", requires: ["commands"], uses: [] }), activate() {}, deactivate() {} },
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

/** The process id of a host: the minimal plugin says it; for others the pool's child with its plugin id. */
function hostPid(pluginId) {
  for (const entry of readFileSync(`/proc/${process.pid}/task/${process.pid}/children`, "utf8").split(" ")) {
    const pid = entry.trim();
    if (pid === "") continue;
    const args = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
    if (args.includes(`--fdash-plugin=${pluginId}`)) return Number(pid);
  }
  throw new Error(`no host process for ${pluginId}`);
}

rmSync(workDir, { recursive: true, force: true });
mkdirSync(workDir, { recursive: true });
const specs = [];
for (let index = 0; index < hosts; index += 1) {
  const pluginId = `minimal-${index}`;
  mkdirSync(join(workDir, pluginId), { recursive: true });
  writeFileSync(join(workDir, pluginId, "server.js"), MINIMAL);
  specs.push({ pluginId, location: join(workDir, pluginId), serverEntry: "server.js", command: "ping" });
}
for (const id of ["checksum", "archive-zip"]) {
  if (!existsSync(join(repo, "plugins", id, "dist/server.js"))) continue;
  const manifest = JSON.parse(readFileSync(join(repo, "plugins", id, "manifest.json"), "utf8"));
  specs.push({
    pluginId: id,
    location: join(repo, "plugins", id),
    serverEntry: "dist/server.js",
    command: manifest.contributes.commands[0]?.id.split(".")[1],
  });
}

const pool = nodePluginDependencies({
  configDir: workDir,
  builtinDir: workDir,
  hostEntry,
  runtimeArgs: [],
  hostReadPaths: [repo],
  version: "measure",
  logger: new RecordingLogger(),
  callTimeoutMs: 10_000,
  idleMs: 600_000,
  store: new PluginStore({
    kv: new InMemoryPluginKvStore(),
    settings: new InMemoryPluginSettingsRepository(),
  }),
}).hosts;
const rows = [];
try {
  for (const spec of specs) {
    const activated = await pool.activate({ ...spec, version: "1.0.0", runtime: "js", network: false });
    if (!activated.ok) throw new Error(`${spec.pluginId}: ${JSON.stringify(activated.error)}`);
    await pool.call({
      pluginId: spec.pluginId,
      call: {
        method: "commands.invoke",
        commandId: `${spec.pluginId}.${spec.command}`,
        context: { selection: [], layout: "dual", pointer: "fine" },
      },
      caller: { userId: "owner", displayName: "Owner" },
      timeoutMs: 10_000,
    });
  }
  // Let start-up garbage settle, as an idle host would.
  await new Promise((done) => setTimeout(done, 2_000));
  for (const spec of specs) rows.push({ plugin: spec.pluginId, ...memoryOf(hostPid(spec.pluginId)) });
} finally {
  await pool.stopAll();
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
