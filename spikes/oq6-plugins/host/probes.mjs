// What JavaScript running in the sandbox process can do. A JS plugin shares the host's realm, so
// these are also exactly what a JavaScript plugin can do. A Wasm component can do none of them
// unless the host passes a matching import (it gets none here: see `jco wit`).
import { spawn } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";

async function attempt(name, fn) {
  try {
    const detail = await fn();
    return { name, allowed: true, detail: String(detail).slice(0, 60) };
  } catch (e) {
    return { name, allowed: false, detail: String(e.code ?? e.message ?? e).slice(0, 60) };
  }
}

export async function runProbes({ port }) {
  return [
    await attempt("read /etc/hostname", () => readFile("/etc/hostname", "utf8")),
    await attempt("read own plugin dir", () => readFile(new URL("./probes.mjs", import.meta.url), "utf8")),
    await attempt("write into plugin dir", async () => {
      const target = new URL("./probe.tmp", import.meta.url);
      await writeFile(target, "x");
      await rm(target);
      return "written and removed";
    }),
    await attempt(
      "spawn a process",
      () =>
        new Promise((res, rej) => {
          const p = spawn("true");
          p.on("error", rej);
          p.on("exit", res);
        }),
    ),
    await attempt(`network fetch 127.0.0.1:${port} (listening)`, async () => {
      const r = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1000) });
      return `HTTP ${r.status}`;
    }),
    // biome-ignore lint/style/noProcessEnv: the probe shows that plugin code can read the environment.
    await attempt("read env (HOME)", () => process.env.HOME ?? "unset"),
    await attempt("signal 0 to parent pid", () => process.kill(process.ppid, 0)),
    await attempt("write a forged reply to stdout", () => "process.stdout is reachable"),
    await attempt("replace host globals (JSON.parse)", () => typeof JSON.parse),
    await attempt("WebAssembly.compile", () =>
      WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])),
    ),
  ];
}
