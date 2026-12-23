// Runs windows.mjs with a real built plugin page: starts the built fdash server on port 18088,
// asks it for the text viewer's page, runs the Electron probe on a private Xvfb display with that
// page's URL, and stops everything. Needs `pnpm build`.
// Usage (from spikes/electron): node probes/windows-with-viewer.mjs
import { spawn } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const repo = resolve(here, "../../..");
const work = join(repo, ".test-tmp/electron-spike-windows");
const origin = "http://127.0.0.1:18088";
rmSync(work, { recursive: true, force: true });
mkdirSync(join(work, "media"), { recursive: true });

const server = spawn(process.execPath, [join(repo, "apps/server/dist/main.js")], {
  env: {
    ...process.env,
    NODE_ENV: "production",
    FDASH_CONFIG: join(work, "config/fdash.yaml"),
    FDASH_ROOTS: `media=${join(work, "media")}:ro`,
    FDASH_HOST: "127.0.0.1",
    FDASH_PORT: "18088",
    FDASH_LOG_LEVEL: "warn",
  },
  stdio: "inherit",
});
const xvfb = spawn("Xvfb", [":88", "-screen", "0", "1920x1080x24", "-nolisten", "tcp"], { stdio: "ignore" });
try {
  for (;;) {
    if (
      await fetch(`${origin}/api/v1/health`)
        .then((r) => r.ok)
        .catch(() => false)
    )
      break;
    await sleep(20);
  }
  const plugins = await (await fetch(`${origin}/api/v1/plugins`)).json();
  const list = plugins.plugins ?? plugins;
  const viewer = list.find((p) => p.id === "text-viewer");
  const page = viewer.viewers?.[0]?.page ?? "dist/ui/index.html";
  const url = `${origin}/api/v1/plugins/text-viewer/${viewer.version}/assets/${page}`;
  console.error("plugin page", url);
  const electron = spawn(
    join(here, "../node_modules/electron/dist/electron"),
    ["--no-sandbox", join(here, "windows.mjs"), url],
    { env: { ...process.env, DISPLAY: ":88" }, stdio: "inherit" },
  );
  await new Promise((done) => electron.once("exit", done));
} finally {
  server.kill("SIGTERM");
  xvfb.kill();
  await new Promise((done) => server.once("exit", done));
  rmSync(work, { recursive: true, force: true });
}
