// Q1 probe: can the Electron main process fork Node children the way fdash's ForkProcessLauncher
// does (child_process.fork, env replaced, Node permission model flags, extra binary pipes fd 4/5,
// own process group)? Run: xvfb-run -a ../node_modules/.bin/electron --no-sandbox fork-permission.mjs
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { app } from "electron";

const child = fileURLToPath(new URL("./fork-child.cjs", import.meta.url));
const allowed = fileURLToPath(new URL(".", import.meta.url));

function run(label, options) {
  return new Promise((done) => {
    const started = performance.now();
    const proc = fork(child, [], {
      detached: true,
      serialization: "json",
      stdio: ["ignore", "inherit", "inherit", "ipc", "pipe", "pipe"],
      ...options,
    });
    let echoed = "";
    proc.stdio[5].on("data", (chunk) => {
      echoed += chunk;
    });
    proc.stdio[4].end("binary-pipe-ok");
    proc.on("message", (message) => {
      done({ label, ms: Math.round(performance.now() - started), echoed, ...message });
      proc.kill();
    });
    proc.on("exit", (code, signal) => done({ label, exit: code, signal }));
    setTimeout(() => {
      done({ label, timeout: true });
      proc.kill("SIGKILL");
    }, 8000);
  });
}

// No top-level await on app.whenReady() in an ESM main: Electron emits `ready` only after the
// entry module finished evaluating, so awaiting it at the top level never resolves.
app.whenReady().then(async () => {
  const results = [
    await run("env replaced, no flags", { env: {} }),
    await run("env replaced, --permission", {
      env: {},
      execArgv: ["--permission", `--allow-fs-read=${allowed}`],
    }),
  ];
  console.log(JSON.stringify({ execPath: process.execPath, results }, null, 2));
  app.quit();
});
