// The Rust core, unchanged, with the WebAssembly test plugin in wasmtime: commands, tasks with files and stored
// values, a crash, a hang, and that the next call works. Usage (paths absolute):
//   node core-check.mjs <fdash-server> <app folder with the plugin host> <wasm host> <work folder> [--show-log]
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const [server, app, host, work, option] = process.argv.slice(2);
const showLog = option === "--show-log";
const component = fileURLToPath(new URL("../../tooling/wasm-test-plugin/plugin.wasm", import.meta.url));
const COMMANDS = ["echo", "crash", "hang", "plan", "task-hash", "task-kv", "task-crash", "task-hang"];

await rm(work, { recursive: true, force: true });
await mkdir(join(work, "root"), { recursive: true });
await mkdir(join(work, "config"));
await mkdir(join(work, "plugins/probe"), { recursive: true });
await cp(component, join(work, "plugins/probe/plugin.wasm"));
await writeFile(join(work, "root/data.bin"), Buffer.alloc(3_000_000, 7));
await writeFile(join(work, "config/fdash.yaml"), "plugins:\n  callTimeoutSeconds: 2\n");
const manifest = {
  id: "probe",
  name: "Probe",
  version: "1.0.0",
  sdk: "^0.5.0",
  description: "Test plugin",
  entry: { server: "plugin.wasm", runtime: "wasm" },
  permissions: { fs: "read", network: [] },
  contributes: {
    commands: COMMANDS.map((name) => ({ id: `probe.${name}`, title: name, placements: ["palette"] })),
  },
};
await writeFile(join(work, "plugins/probe/manifest.json"), JSON.stringify(manifest));

const port = 18700;
const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^fdash_/i.test(name)));
const core = spawn(server, [], {
  stdio: ["ignore", showLog ? "inherit" : "ignore", "inherit"],
  env: {
    ...own,
    FDASH_CONFIG: join(work, "config/fdash.yaml"),
    FDASH_ROOTS: `a=${join(work, "root")}:rw`,
    FDASH_HOST: "127.0.0.1",
    FDASH_PORT: String(port),
    FDASH_APP_DIR: app,
    FDASH_BUILTIN_PLUGINS_DIR: join(work, "plugins"),
    FDASH_NODE: host,
  },
});
const api = `http://127.0.0.1:${port}/api/v1`;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const ask = async (method, path, body) => {
  const response = await fetch(`${api}${path}`, {
    method,
    headers: { "x-fdash": "1", ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json().catch(() => undefined) };
};
const command = (name) =>
  ask("POST", `/plugins/probe/commands/probe.${name}`, {
    selection: [{ rootId: "a", segments: ["data.bin"] }],
    cwd: { rootId: "a", segments: [] },
    layout: "dual",
    pointer: "fine",
  });
const job = async (id, until) => {
  for (;;) {
    const { body } = await ask("GET", `/jobs/${id}`);
    if (until(body)) return body;
    await pause(50);
  }
};
const task = async (name) => {
  const { status, body } = await command(`task-${name}`);
  assert.equal(body?.type, "task", `${name}: ${status} ${JSON.stringify(body)}`);
  return body.job.id;
};
const ended = ({ status }) => ["completed", "failed", "cancelled", "succeeded"].includes(status);
const passed = (what) => console.log(`ok   ${what}`);

try {
  while (!(await fetch(`${api}/health`).catch(() => undefined))?.ok) await pause(20);
  const echo = async () => {
    const { body, status } = await command("echo");
    assert.equal(body?.type, "message", `${status} ${JSON.stringify(body)}`);
  };
  await echo();
  passed("a command");
  assert.equal((await command("plan")).body.type, "plan");
  passed("a plan");
  const hash = await job(await task("hash"), ended);
  const report = await ask("GET", `/jobs/${hash.id}/report`);
  assert.equal(report.body.rows?.[0]?.size, 3_000_000, JSON.stringify(report.body));
  passed("a task that reads a file as a stream");
  for (const runs of [1, 2]) {
    const { id } = await job(await task("kv"), ended);
    assert.equal((await ask("GET", `/jobs/${id}/report`)).body.rows[0].runs, runs);
  }
  passed("stored values");
  const crashed = await job(await task("crash"), ended);
  passed(`a crash in a task: ${crashed.status}, ${JSON.stringify(crashed.error ?? null).slice(0, 160)}`);
  const hanging = await task("hang");
  await job(hanging, ({ status }) => status === "running");
  await pause(500);
  const { status } = await ask("POST", `/jobs/${hanging}/cancel`);
  assert.ok(status < 300, `cancel answered ${status}`);
  passed(`an endless loop in a task, cancelled: ${(await job(hanging, ended)).status}`);
  for (const name of ["crash", "hang"]) {
    const failed = await command(name);
    assert.ok(failed.status >= 500, JSON.stringify(failed));
    for (let tries = 0; ; tries += 1) {
      const again = await command("echo");
      if (again.body?.type === "message") break;
      assert.ok(tries < 40, JSON.stringify(again));
      await pause(250);
    }
    passed(`${name} in the host: HTTP ${failed.status} ${failed.body.error.code}, and the next call works`);
  }
} finally {
  core.kill();
}
