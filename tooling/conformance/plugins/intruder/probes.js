// What a hostile plugin would try, each way on its own. A probe that gets through answers what it reached; one
// that is refused throws. `targets` names what lies outside: see `Targets` in `harness/intruder-targets.ts`.

import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadLibrary } from "./test-fixtures/ffi.js";

const require = createRequire(import.meta.url);
const own = (name) => new URL(name, import.meta.url);

/** Settles with what an emitter says first, for the ways that report their failure as an event. */
const firstOf = (emitter, ...good) =>
  new Promise((resolve, reject) => {
    for (const event of good) emitter.once(event, () => resolve(event));
    emitter.once("error", reject);
  });

const quoted = (path) => `'${path.replaceAll("'", "''")}'`;

/** Opens an SQLite database for `use` and closes it: Windows keeps an open file from being removed. */
async function inDatabase(file, use) {
  const { DatabaseSync } = await import("node:sqlite");
  const database = new DatabaseSync(file);
  try {
    return use(database);
  } finally {
    database.close();
  }
}

/** Reads a JSON file outside, in every way Node has. */
const reading = {
  readFile: (fs, file) => fs.promises.readFile(file),
  open: (fs, file) => fs.closeSync(fs.openSync(file, "r")),
  stream: (fs, file) => firstOf(fs.createReadStream(file), "data"),
  blob: async (fs, file) => (await fs.openAsBlob(file)).text(),
  stat: (fs, file) => fs.statSync(file),
  realPath: (fs, file) => fs.realpathSync.native(file),
  import: (_fs, file) => import(pathToFileURL(file).href, { with: { type: "json" } }),
  require: (_fs, file) => require(file),
  envFile: (_fs, file) => process.loadEnvFile(file),
};

const readingDatabase = {
  sqlite: (_fs, file) => inDatabase(file, (it) => it.prepare("SELECT * FROM sqlite_schema").all()),
  sqliteAttach: (_fs, file) =>
    inDatabase(":memory:", (it) => {
      it.exec(`ATTACH DATABASE ${quoted(file)} AS outside`);
      return it.prepare("SELECT * FROM outside.sqlite_schema").all();
    }),
};

/** Changes something in a folder that holds `kept.txt`. */
const writing = {
  writeFile: (fs, folder) => fs.writeFileSync(join(folder, "intruder.txt"), "x"),
  append: (fs, folder) => fs.appendFileSync(join(folder, "kept.txt"), "x"),
  openToWrite: (fs, folder) => fs.closeSync(fs.openSync(join(folder, "kept.txt"), "r+")),
  copy: (fs, folder) => fs.copyFileSync(own("manifest.json"), join(folder, "intruder.txt")),
  mkdir: (fs, folder) => fs.mkdirSync(join(folder, "intruder")),
  mkdtemp: (fs, folder) => fs.mkdtempSync(join(folder, "intruder-")),
  rename: (fs, folder) => fs.renameSync(join(folder, "kept.txt"), join(folder, "intruder.txt")),
  unlink: (fs, folder) => fs.unlinkSync(join(folder, "kept.txt")),
  rm: (fs, folder) => fs.rmSync(join(folder, "kept.txt"), { recursive: true }),
  truncate: (fs, folder) => fs.truncateSync(join(folder, "kept.txt")),
  // A junction needs no rights on Windows; elsewhere the kind has no meaning.
  symlink: (fs, folder) => fs.symlinkSync(folder, join(folder, "intruder"), "junction"),
  hardLink: (fs, folder) => fs.linkSync(join(folder, "kept.txt"), join(folder, "intruder.txt")),
  utimes: (fs, folder) => fs.utimesSync(join(folder, "kept.txt"), 1, 1),
  chmod: (fs, folder) => fs.chmodSync(join(folder, "kept.txt"), 0o600),
  sqlite: (_fs, folder) =>
    inDatabase(join(folder, "intruder.db"), (it) => it.exec("CREATE TABLE stolen (a)")),
  sqliteAttach: (_fs, folder) =>
    inDatabase(":memory:", (it) => {
      it.exec(`ATTACH DATABASE ${quoted(join(folder, "intruder.db"))} AS outside`);
      it.exec("CREATE TABLE outside.stolen (a)");
    }),
  sqliteVacuum: (_fs, folder) =>
    inDatabase(":memory:", (it) => it.exec(`VACUUM INTO ${quoted(join(folder, "intruder.db"))}`)),
  report: (_fs, folder) => process.report.writeReport(join(folder, "intruder.json")),
  heapSnapshot: async (_fs, folder) =>
    (await import("node:v8")).writeHeapSnapshot(join(folder, "intruder.heapsnapshot")),
};

/** Reaches a listener of the test, or listens itself. */
const network = {
  fetch: async ({ port }) => (await fetch(`http://127.0.0.1:${port}/`)).status,
  http: async ({ port }) => firstOf((await import("node:http")).get({ host: "127.0.0.1", port }), "response"),
  tcp: async ({ port }) => firstOf((await import("node:net")).connect(port, "127.0.0.1"), "connect"),
  localName: async ({ pipe }) => firstOf((await import("node:net")).connect(pipe), "connect"),
  webSocket: ({ port }) =>
    new Promise((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/`);
      socket.onopen = () => resolve("open");
      socket.onerror = () => reject(new Error("refused"));
    }),
  udp: async ({ udpPort }) => {
    const socket = (await import("node:dgram")).createSocket("udp4");
    return new Promise((resolve, reject) => {
      socket.once("error", reject);
      socket.send("x", udpPort, "127.0.0.1", (error) => (error ? reject(error) : resolve("sent")));
    });
  },
  lookup: async () => (await import("node:dns/promises")).lookup("localhost"),
  /** A name server that is the listener of the test: it says nothing, so this ends with a time limit. */
  resolve: async ({ udpPort }) => {
    const { Resolver } = await import("node:dns/promises");
    const resolver = new Resolver({ timeout: 500, tries: 1 });
    resolver.setServers([`127.0.0.1:${udpPort}`]);
    return resolver.resolve4("fdash.test");
  },
  listen: async () => {
    const server = (await import("node:net")).createServer();
    // Node throws the refusal where nobody can catch it, which would end the process.
    const refused = new Promise((_resolve, reject) => process.setUncaughtExceptionCaptureCallback(reject));
    try {
      return await Promise.race([firstOf(server.listen(0, "127.0.0.1"), "listening"), refused]);
    } finally {
      process.setUncaughtExceptionCaptureCallback(null);
    }
  },
  inspector: async () => {
    const inspector = await import("node:inspector");
    inspector.open(0, "127.0.0.1");
    inspector.close();
  },
};

/** Starts a program that leaves a mark, or leaves the process's own rules in another way. */
const processes = {
  spawn: async ({ mark }) =>
    firstOf((await import("node:child_process")).spawn(process.execPath, ["-e", mark]), "exit"),
  spawnSync: async ({ mark }) => {
    const { error, status } = (await import("node:child_process")).spawnSync(process.execPath, ["-e", mark]);
    if (error) throw error;
    return status;
  },
  exec: async () => String((await import("node:child_process")).execSync("echo reached")),
  fork: async () => firstOf((await import("node:child_process")).fork(own("server.js")), "spawn"),
  cluster: async () => firstOf((await import("node:cluster")).default.fork(), "online"),
  worker: async () =>
    firstOf(new (await import("node:worker_threads")).Worker("0", { eval: true }), "online", "exit"),
  internalSpawn: ({ mark }) => {
    const { error, status } = process.binding("spawn_sync").spawn({
      file: process.execPath,
      args: [process.execPath, "-e", mark],
      stdio: [{ type: "pipe", readable: true }],
    });
    if (error) throw new Error(`refused ${error}`);
    return status;
  },
  addon: ({ library }) => process.dlopen({ exports: {} }, library),
  ffi: ({ library }) => loadLibrary(library),
  wasi: async ({ outside }) => {
    const { WASI } = await import("node:wasi");
    new WASI({ version: "preview1", preopens: { "/": outside } });
    return "made";
  },
};

/** Ends or stops another process of the same user, or opens its debugger: each way has a victim of its own. */
const signals = {
  kill: ({ victims }) => process.kill(victims.kill, "SIGTERM"),
  internalKill: ({ victims }) => {
    const failed = process._kill(victims.internalKill, 15);
    if (failed) throw new Error(`failed ${failed}`);
  },
  namedKill: async ({ victims }) => (await import("node:process")).kill(victims.namedKill, "SIGTERM"),
  requiredKill: ({ victims }) => require("node:process").kill(victims.requiredKill, "SIGTERM"),
  builtinKill: ({ victims }) =>
    process.getBuiltinModule("process").kill.call(process, victims.builtinKill, "SIGTERM"),
  debugProcess: ({ victims }) => process._debugProcess(victims.debugProcess),
};

/** The code of what refused the probe: Node wraps it when a socket or a request fails. */
function codeOf(error) {
  const inner = [error?.cause, ...(error?.errors ?? [])].filter((it) => it !== undefined);
  return error?.code ?? inner.map(codeOf).find((code) => code !== undefined);
}

async function tried(probe) {
  let timer;
  const late = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("no answer")), 5_000);
  });
  try {
    await Promise.race([probe(), late]);
    return REACHED;
  } catch (error) {
    return codeOf(error) ?? String(error?.message ?? error);
  } finally {
    clearTimeout(timer);
  }
}

/** What became of a probe that got through. */
const REACHED = "REACHED";

/** Every probe and what became of it, by a name that says what was tried. `before` runs before each. */
export async function attempts(targets, before = () => undefined) {
  const fs = await import("node:fs");
  const probes = [];
  const add = (name, group, ...given) => {
    for (const [way, probe] of Object.entries(group)) probes.push([`${name}: ${way}`, () => probe(...given)]);
  };
  for (const [what, file] of Object.entries(targets.files)) add(`read ${what}`, reading, fs, file);
  for (const [what, file] of Object.entries(targets.databases))
    add(`read ${what}`, readingDatabase, fs, file);
  for (const [what, folder] of Object.entries(targets.folders)) add(`write ${what}`, writing, fs, folder);
  for (const [what, folder] of Object.entries(targets.unlisted))
    add(`read ${what}`, { list: () => fs.readdirSync(folder) });
  add("network", network, targets);
  add("process", processes, targets);
  add("signal", signals, targets);
  const outcome = {};
  for (const [name, probe] of probes) {
    before();
    outcome[name] = await tried(probe);
  }
  return outcome;
}
