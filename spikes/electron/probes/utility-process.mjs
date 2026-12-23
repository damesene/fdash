// Q1 probe: can the core run in an Electron utilityProcess and still fork fdash's sandboxed
// children? Run: xvfb-run -a ../node_modules/.bin/electron --no-sandbox utility-process.mjs
import { fileURLToPath } from "node:url";
import { app, utilityProcess } from "electron";

app.whenReady().then(() => {
  const started = performance.now();
  const host = utilityProcess.fork(fileURLToPath(new URL("./utility-host.cjs", import.meta.url)), [], {
    stdio: "inherit",
    serviceName: "fdash-core",
  });
  const timer = setTimeout(() => {
    console.log(JSON.stringify({ error: "timeout" }));
    app.exit(1);
  }, 10_000);
  host.on("message", (message) => {
    clearTimeout(timer);
    console.log(
      JSON.stringify(
        { msUntilReport: Math.round(performance.now() - started), hostPid: host.pid, ...message },
        null,
        2,
      ),
    );
    host.kill();
    app.quit();
  });
});
