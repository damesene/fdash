// Runs inside an Electron utilityProcess: forks a grandchild the way fdash's ForkProcessLauncher
// does (permission flags, binary pipes) and reports what it got, through the parent port.
const { fork } = require("node:child_process");
const path = require("node:path");

const started = Date.now();
const child = fork(path.join(__dirname, "fork-child.cjs"), [], {
  detached: true,
  env: {},
  execArgv: ["--permission", `--allow-fs-read=${__dirname}`],
  serialization: "json",
  stdio: ["ignore", "inherit", "inherit", "ipc", "pipe", "pipe"],
});
let echoed = "";
child.stdio[5].on("data", (c) => (echoed += c));
child.stdio[4].end("binary-pipe-ok");
child.on("message", (message) => {
  process.parentPort.postMessage({
    host: {
      execPath: process.execPath,
      type: process.type ?? null,
      sqlite: typeof require("node:sqlite").DatabaseSync,
    },
    grandchild: { ms: Date.now() - started, echoed, ...message },
  });
  child.kill();
});
child.on("error", (error) => process.parentPort.postMessage({ error: String(error) }));
