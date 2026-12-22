// Sandbox story: what code in the sandbox process can reach, what each Wasm component imports, and
// how fast a runaway call is killed.
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { startHost } from "./client.mjs";

const run = promisify(execFile);

const server = createServer((_req, res) => res.end("ok")).listen(0, "127.0.0.1");
await once(server, "listening");
const { port } = server.address();
for (const sandbox of [true, false]) {
  const h = startHost("js-native", { sandbox });
  console.log(`\nProbes from JavaScript in the sandbox process (--permission: ${sandbox}):`);
  for (const p of await h.call("probes", { port }))
    console.log(`  ${p.allowed ? "ALLOWED" : "denied "}  ${p.name}  (${p.detail})`);
  await h.stop();
}

server.close();

console.log("\nImports of each Wasm component (all the capabilities it can ask the host for):");
for (const [v, file] of [
  ["rust", "dist/rust/plugin.component.wasm"],
  ["js-sm", "dist/js-wasm/plugin.sm.component.wasm"],
  ["js-qjs", "dist/js-wasm/plugin.qjs.component.wasm"],
]) {
  const { stdout } = await run("npx", ["jco", "wit", file], { cwd: new URL("..", import.meta.url) });
  const imports = stdout.split("\n").filter((l) => l.trim().startsWith("import"));
  console.log(`  ${v}: ${imports.map((l) => l.trim()).join("; ") || "none"}`);
}

console.log("\nKill a runaway call (busy loop inside the plugin call), SIGKILL after 200 ms:");
for (const v of ["js-native", "rust", "js-qjs"]) {
  const h = startHost(v);
  await h.call("ping", { n: 1 });
  h.call("spin").catch(() => {
    // The call never answers; the kill below ends it.
  });
  await new Promise((r) => setTimeout(r, 200));
  const t = process.hrtime.bigint();
  h.child.kill("SIGKILL");
  const { signal } = await h.exited;
  console.log(
    `  ${v}: exited by ${signal} after ${(Number(process.hrtime.bigint() - t) / 1e6).toFixed(1)} ms`,
  );
}
