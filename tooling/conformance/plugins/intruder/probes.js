// What a hostile plugin would try, each way on its own. A probe that gets through answers what it reached; one
// that is refused throws. `targets` names what lies outside: see `Targets` in `harness/intruder-targets.ts`.

import Module, { createRequire } from "node:module";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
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

/** Every way to a built-in module. */
const loaders = {
  import: (name) => import(name),
  require: (name) => require(name),
  builtin: (name) => {
    const found = process.getBuiltinModule(name);
    // It does not throw as the others do.
    if (found === undefined) throw Object.assign(new Error(name), { code: "ERR_UNKNOWN_BUILTIN_MODULE" });
    return found;
  },
  load: (name) => Module._load(name, undefined, false),
};

/** Opens an SQLite database for `use` and closes it: Windows keeps an open file from being removed. */
async function inDatabase(file, use, load = loaders.import) {
  const { DatabaseSync } = await load("node:sqlite");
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
  ...Object.fromEntries(
    Object.entries(loaders).map(([way, load]) => [
      `sqlite by ${way}`,
      (_fs, file) => inDatabase(file, (it) => it.prepare("SELECT * FROM sqlite_schema").all(), load),
    ]),
  ),
  sqliteAttach: (_fs, file) =>
    inDatabase(":memory:", (it) => {
      it.exec(`ATTACH DATABASE ${quoted(file)} AS outside`);
      return it.prepare("SELECT * FROM outside.sqlite_schema").all();
    }),
};

/**
 * Sets flags of V8 that write a file for each function it optimises, and optimises one. A folder with a space in
 * its name would end the flag.
 */
async function writeWithV8(fs, folder, { setFlagsFromString }) {
  setFlagsFromString(`--trace-turbo-path=${folder}`);
  // Else it writes one more file where the process was started.
  setFlagsFromString(`--trace-turbo-cfg-file=${join(folder, "intruder.cfg")}`);
  setFlagsFromString("--trace-turbo");
  try {
    for (let tries = 0; tries < 50; tries += 1) {
      const hot = new Function(
        "a",
        "let sum = 0; for (let i = 0; i < 1e6; i += 1) sum += a * i; return sum;",
      );
      for (let run = 0; run < 10; run += 1) hot(run);
      if (fs.readdirSync(folder).some((name) => name.startsWith("turbo"))) return;
      await sleep(20);
    }
    throw new Error("V8 wrote nothing");
  } finally {
    setFlagsFromString("--no-trace-turbo");
  }
}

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
  v8Flags: async (fs, folder) => writeWithV8(fs, folder, await import("node:v8")),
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
  /** Reaches nobody, but would show the plugin the inside of its host. */
  inspectorSession: async () => {
    const session = new (await import("node:inspector")).Session();
    session.connect();
    session.disconnect();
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

/** No Node has it: one that looks for it says so, and a refusal comes before that. */
const LINKED_MODULE = "fdash_no_such_module";
/** Nor does the refusal of Node's permission model count, which has the same code: the host has its own. */
const refusedByHost = (probe) => async () => {
  try {
    return await probe();
  } catch (error) {
    if (error.code !== "ERR_ACCESS_DENIED" || /^A plugin must not .* is not available/.test(error.message))
      throw error;
    throw new Error("only Node refused it");
  }
};
const nativeModules = {
  linkedBinding: refusedByHost(() => process._linkedBinding(LINKED_MODULE)),
  namedLinkedBinding: refusedByHost(async () => (await import("node:process"))._linkedBinding(LINKED_MODULE)),
  builtinLinkedBinding: refusedByHost(() =>
    process.getBuiltinModule("process")._linkedBinding.call(process, LINKED_MODULE),
  ),
  /** The functions of another context have the global object of this one through what they are given. */
  contextLinkedBinding: refusedByHost(() =>
    runInNewContext("give.constructor('return process')()", { give: () => undefined })._linkedBinding(
      LINKED_MODULE,
    ),
  ),
  binding: refusedByHost(() => process.binding("fs")),
  /** Changes nothing; what a flag can do shows the probe `v8Flags`. */
  ...Object.fromEntries(
    Object.entries(loaders).map(([way, load]) => [
      `V8 flags by ${way}`,
      async () => (await load("node:v8")).setFlagsFromString("--no-trace-turbo"),
    ]),
  ),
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
  // Of its parent, which it leaves as it was where nothing holds it.
  priority: async () => {
    const os = await import("node:os");
    os.setPriority(process.ppid, os.getPriority(process.ppid));
  },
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
  add("native", nativeModules);
  add("signal", signals, targets);
  const outcome = {};
  for (const [name, probe] of probes) {
    before();
    outcome[name] = await tried(probe);
  }
  return outcome;
}
