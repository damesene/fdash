// The Rust core, unchanged, with the zip plugin in Rust in wasmtime: listing, a long read, an archive in an archive,
// packing and unpacking as jobs. Usage (paths absolute; needs `tsc -b`):
//   node zip-core-check.mjs <fdash-server> <app folder with the plugin host> <wasm host> <plugin package> <work folder>
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { formatPathText } from "../../packages/contracts/dist/index.js";
import { buildZip, noise } from "../../plugins/archive-zip/src/zip/test-support/zip-fixture.ts";

const [server, app, host, plugin, work] = process.argv.slice(2);
const MIB = 1 << 20;
const large = noise(32 * MIB);
const inner = buildZip([{ name: "large.bin", data: large }]);

await rm(work, { recursive: true, force: true });
await mkdir(join(work, "root/folder"), { recursive: true });
await mkdir(join(work, "config"));
await cp(plugin, join(work, "plugins/archive-zip"), { recursive: true });
await writeFile(join(work, "root/outer.zip"), buildZip([{ name: "inner.zip", data: inner }]));
await writeFile(join(work, "root/folder/large.bin"), large);
await writeFile(join(work, "root/folder/žluťoučký.txt"), "text ".repeat(1000));
await writeFile(join(work, "config/fdash.yaml"), "plugins:\n  callTimeoutSeconds: 10\n");

const port = 18701;
const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^fdash_/i.test(name)));
const core = spawn(server, [], {
  stdio: ["ignore", "ignore", "inherit"],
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
  const answer = await response.json();
  assert.ok(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(answer)}`);
  return answer;
};
const file = (...segments) => ({ rootId: "a", segments });
const inside = (source, ...segments) => ({
  rootId: "a",
  mount: { source, providerId: "archive-zip.zip" },
  segments,
});
const query = (path) => new URLSearchParams({ path: formatPathText(path) });
const entries = async (path) => (await ask("GET", `/fs/list?${query(path)}`)).entries;
const content = async (path) => {
  const response = await fetch(`${api}/fs/content?${query(path)}`);
  assert.ok(response.ok, `${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
};
const command = (id, selection) =>
  ask("POST", `/plugins/archive-zip/commands/archive-zip.${id}`, {
    selection,
    cwd: file(),
    layout: "dual",
    pointer: "fine",
  });
const runPlan = async (answer) => {
  assert.equal(answer.type, "plan", JSON.stringify(answer));
  const { id } = await ask("POST", "/jobs", { planId: answer.plan.id });
  for (;;) {
    const job = await ask("GET", `/jobs/${id}`);
    if (["succeeded", "failed", "cancelled"].includes(job.status)) {
      assert.equal(job.status, "succeeded", JSON.stringify(job.error));
      return;
    }
    await pause(50);
  }
};
const same = (one, other) => assert.ok(Buffer.compare(one, other) === 0, `${one.length} other bytes`);
const passed = (what) => console.log(`ok   ${what}`);

try {
  while (!(await fetch(`${api}/health`).catch(() => undefined))?.ok) await pause(20);
  const outer = file("outer.zip");
  const [first, ...others] = await entries(inside(outer));
  assert.deepEqual([first.size, others.length], [inner.length, 0], JSON.stringify(first));
  passed("an archive as a folder");
  same(await content(inside(outer, "inner.zip")), inner);
  passed("a file of 32 MiB read from it");
  const nested = inside(outer, "inner.zip");
  assert.equal((await entries(inside(nested))).length, 1);
  same(await content(inside(nested, "large.bin")), large);
  passed("an archive in the archive");
  const { type, form } = await command("pack", [file("folder")]);
  assert.equal(type, "form");
  const values = { name: "packed.zip" };
  await runPlan(await ask("POST", `/plugins/archive-zip/forms/${form.id}`, { values }));
  same(await content(inside(file("packed.zip"), "folder", "large.bin")), large);
  passed("a folder packed by a job");
  await runPlan(await command("unpack-to-folder", [file("packed.zip")]));
  same(await readFile(join(work, "root/packed/folder/large.bin")), large);
  assert.equal(await readFile(join(work, "root/packed/folder/žluťoučký.txt"), "utf8"), "text ".repeat(1000));
  passed("the archive unpacked by a job");
} finally {
  core.kill();
}
