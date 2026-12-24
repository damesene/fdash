// Asks the executable given as argument, the core of the desktop app in a prepared folder, for what the page
// gets over the `fdash:` scheme. Fails where an answer is not the expected one (../desktop.rs).
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_OPEN_SCHEME_REQUESTS } from "../../../../../apps/desktop/dist/main/core/link-relay.js";
import { DesktopLog } from "../../../../../apps/desktop/dist/main/logging/desktop-log.js";
import {
  API_VERSION,
  encodeQuery,
  LARGE_BODY_LIMIT_BYTES,
} from "../../../../../packages/contracts/dist/index.js";
import { Page, startApp } from "./app-without-electron.mjs";

const [executable, folder] = process.argv.slice(2);
setTimeout(() => process.exit(3), 60_000).unref();

const fail = (problem) => {
  throw new Error(problem);
};
const log = new DesktopLog({ sink: { write: () => undefined } });
const { core } = startApp({ executable, folder, log, onFailed: fail, onProblem: fail });
const page = new Page();
const connected = page.renewed();
core.connectWindow(page);
await connected;

const ask = (path, init) => core.fetch(new Request(`fdash://app${path}`, init));
const content = (path) => `/api/v1/fs/content${encodeQuery({ path })}`;
/** Of an answer whose body nobody reads. As Electron does, it says so: an unread one keeps its place. */
const status = async (response) => {
  await response.body?.cancel();
  return response.status;
};
const code = async (response) => (await response.json()).error.code;

// File content, with ranges, HEAD and the content policy.
const whole = await ask(content("/media/a.txt"));
assert.equal(whole.status, 200);
assert.equal(await whole.text(), "hello");
assert.match(whole.headers.get("content-security-policy"), /^sandbox;/);
assert.equal(whole.headers.get("x-fdash-api-version"), API_VERSION);
const part = await ask(content("/media/a.txt"), { headers: { range: "bytes=3-" } });
assert.deepEqual([part.status, part.headers.get("content-range")], [206, "bytes 3-4/5"]);
assert.equal(await part.text(), "lo");
const outside = await ask(content("/media/a.txt"), { headers: { range: "bytes=50-" } });
assert.deepEqual([outside.status, outside.headers.get("content-range")], [416, "bytes */5"]);
const head = await ask(content("/media/a.txt"), { method: "HEAD" });
assert.deepEqual([head.status, head.headers.get("content-length"), head.body], [200, "5", null]);

// Errors with the contracts' body and status.
const missing = await ask(content("/media/nothing.txt"));
assert.deepEqual([missing.status, await code(missing)], [404, "NOT_FOUND"]);
const invalid = await ask("/api/v1/fs/content?path=a%FF");
assert.deepEqual([invalid.status, await code(invalid)], [400, "VALIDATION_ERROR"]);
for (const path of ["/api/v1/roots", "/api/v1/plugins/%FF/1.0.0/assets/ui/index.html", "/assets/gone.js"])
  assert.equal(await status(await ask(path)), 404, path);

// The page of a plugin, and the file it reads by capability.
const asset = await ask("/api/v1/plugins/viewer/1.0.0/assets/ui/index.html");
assert.deepEqual([asset.status, await asset.text()], [200, "<p>plugin</p>"]);
assert.match(asset.headers.get("content-security-policy"), /^sandbox allow-scripts;/);
assert.equal(await status(await ask("/api/v1/plugins/viewer/1.0.0/assets/manifest.json")), 404);
const grant = await page.call("pluginFileUrl", {
  params: { id: "viewer" },
  query: { path: "/media/a.txt" },
});
const capability = `/api/v1/fs/cap${encodeQuery({ token: grant.value.token })}`;
const read = await ask(capability, { headers: { range: "bytes=0-1" } });
assert.deepEqual([read.status, await read.text()], [206, "he"]);
const preflight = await ask(capability, { method: "OPTIONS" });
assert.deepEqual([preflight.status, preflight.headers.get("access-control-allow-headers")], [204, "range"]);

// Changes only from the app's own page.
const upload = (headers, body = "uploaded", name = "new.txt") =>
  ask(`/api/v1/fs/upload${encodeQuery({ dir: "/media", name })}`, {
    method: "PUT",
    headers,
    body,
    duplex: "half",
  });
const own = { "x-fdash": "1", origin: "fdash://app" };
for (const headers of [{}, { "x-fdash": "1", origin: "null" }, { origin: "fdash://app" }]) {
  const refused = await upload(headers);
  assert.deepEqual([refused.status, await code(refused)], [403, "PERMISSION_DENIED"]);
}
assert.equal(await status(await upload(own)), 200);
assert.equal(readFileSync(join(folder, "media", "new.txt"), "utf8"), "uploaded");
const install = await ask("/api/v1/plugins", { method: "POST", headers: own, body: "no zip" });
assert.deepEqual([install.status, await code(install)], [400, "VALIDATION_ERROR"]);
const file = { path: ["job.txt"], size: 3 };
const started = await page.call("createUploadJob", {
  body: { targetDir: { rootId: "media", segments: [] }, files: [file], folders: [], conflictPolicy: "ask" },
});
assert.equal(started.ok, true, JSON.stringify(started));
const sent = await ask(`/api/v1/jobs/${started.value.job.id}/files/0`, {
  method: "PUT",
  headers: own,
  body: "job",
});
assert.equal((await sent.json()).job.status, "succeeded");

// More bytes than a stream may have on its way, both ways, and a page that goes away in the middle.
const big = Buffer.alloc(5 * 1024 * 1024 + 7, "0123456789");
assert.equal(await status(await upload(own, big, "big.bin")), 200);
assert.ok(readFileSync(join(folder, "media", "big.bin")).equals(big));
const back = await ask(content("/media/big.bin"));
assert.ok(Buffer.from(await back.arrayBuffer()).equals(big));
const leaving = new ReadableStream({
  start: (controller) => controller.enqueue(new Uint8Array(10)),
  pull: (controller) => controller.error(new Error("The page is gone")),
});
assert.notEqual(await status(await upload(own, leaving, "part.bin")), 200);
assert.ok(!(await page.names()).includes("part.bin"));

// Pages that stop reading hold up neither route calls nor each other; what is over the limit waits.
const stopped = [];
for (let n = 1; n < MAX_OPEN_SCHEME_REQUESTS; n += 1) stopped.push(await ask(content("/media/big.bin")));
assert.equal(await (await ask(content("/media/a.txt"))).text(), "hello");
assert.ok((await page.names()).includes("big.bin"));
stopped.push(await ask(content("/media/big.bin")));
let answered = false;
const waiting = ask(content("/media/a.txt")).then((response) => {
  answered = true;
  return response.text();
});
await page.names();
assert.equal(answered, false);
await stopped.pop().body.cancel();
assert.equal(await waiting, "hello");
await Promise.all(stopped.map((response) => response.body.cancel()));
// The files are closed then: Windows deletes no open one.
rmSync(join(folder, "media", "big.bin"), { maxRetries: 20, retryDelay: 50 });

// A message that is too long is refused, and the next one is served.
const tooLong = await page.call("createFolder", {
  body: { name: "x".repeat(LARGE_BODY_LIMIT_BYTES + 65_536) },
});
assert.equal(tooLong.error.error.code, "VALIDATION_ERROR");
writeFileSync(join(folder, "media", "last.txt"), "");
assert.ok((await page.names()).includes("last.txt"));

await core.stop();
process.exit(0);
