// `pnpm check`: runs the gate's steps concurrently where they do not depend on each other, so the
// whole gate stays under the 2 minutes AGENTS.md sets on a 3-core machine. Each step is a package
// script; its output is streamed with a `[name]` prefix, and the exit code is 0 only when every step passed.
//
// Order: the type build first (ESLint's type-aware rules and the process suite read its output),
// meanwhile the quick static checks; then ESLint and the main Vitest run side by side; the timing
// tests last and alone, so their limits measure fdash and not the other steps
// (docs/testing.md "Timing tests").
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { pnpmCommand } from "./pnpm-command.mjs";

/** At most this many steps run at once, so a 3-core machine is not overloaded. */
const CONCURRENCY = 3;

/** `after`: steps that must succeed first. `alone`: waits for every other step and runs by itself. */
const STEPS = [
  { name: "typecheck", script: "typecheck", after: [] },
  { name: "biome", script: "lint:biome", after: [] },
  { name: "arch", script: "arch", after: [] },
  { name: "knip", script: "knip", after: [] },
  { name: "eslint", script: "lint:eslint", after: ["typecheck"] },
  { name: "vitest", script: "test:suites", after: ["typecheck"] },
  // Answers at once while no Rust input changed since its last pass (tooling/rust/check.mjs). Its
  // tests start the built plugin host.
  { name: "rust", script: "check:rust", after: ["typecheck"] },
  // Answers at once like `rust`, whose build it uses (tooling/check/conformance.mjs).
  { name: "conformance", script: "check:conformance", after: ["rust"] },
  { name: "perf", script: "test:perf", after: ["vitest"], alone: true },
];

const root = fileURLToPath(new URL("../..", import.meta.url));
const [pnpm, ...pnpmArgs] = pnpmCommand();
// Node caches compiled modules of the steps' own processes (ESLint, Vitest and its test workers), so
// later runs start them faster. Node checks each entry against the source, so a stale entry is never
// used. Workers and plugin hosts that the process tests start do not see it: their launcher passes
// an explicit environment.
const compileCache = fileURLToPath(new URL("../../node_modules/.cache/node-compile-cache", import.meta.url));
mkdirSync(compileCache, { recursive: true });
const env = { ...process.env, NODE_COMPILE_CACHE: compileCache };

/** @type {Map<string, { state: "waiting" | "running" | "passed" | "failed" | "skipped", code: number, ms: number }>} */
const status = new Map(STEPS.map((step) => [step.name, { state: "waiting", code: 0, ms: 0 }]));
const started = Date.now();

function prefixLines(name, stream, target) {
  let rest = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) target.write(`[${name}] ${line}\n`);
  });
  stream.on("end", () => {
    if (rest !== "") target.write(`[${name}] ${rest}\n`);
  });
}

function run(step) {
  const entry = status.get(step.name);
  entry.state = "running";
  const begin = Date.now();
  return new Promise((resolve) => {
    const child = spawn(pnpm, [...pnpmArgs, "run", "--silent", step.script], {
      cwd: root,
      env,
      stdio: "pipe",
    });
    prefixLines(step.name, child.stdout, process.stdout);
    prefixLines(step.name, child.stderr, process.stderr);
    child.on("close", (code, signal) => {
      entry.ms = Date.now() - begin;
      entry.code = code ?? (signal === null ? 1 : 128);
      entry.state = entry.code === 0 ? "passed" : "failed";
      resolve();
    });
    child.on("error", (error) => {
      process.stderr.write(`[${step.name}] ${error.message}\n`);
    });
  });
}

const isDone = (name) => ["passed", "failed", "skipped"].includes(status.get(name).state);
const running = () => [...status.values()].filter((entry) => entry.state === "running").length;

/** Marks steps whose prerequisites failed as skipped and returns the steps that may start now. */
function ready() {
  for (const step of STEPS) {
    const entry = status.get(step.name);
    if (entry.state !== "waiting") continue;
    if (step.after.some((name) => ["failed", "skipped"].includes(status.get(name).state))) {
      entry.state = "skipped";
    }
  }
  return STEPS.filter((step) => {
    if (status.get(step.name).state !== "waiting") return false;
    if (!step.after.every((name) => status.get(name).state === "passed")) return false;
    if (step.alone) return STEPS.every((other) => other === step || isDone(other.name));
    return true;
  });
}

await new Promise((finish) => {
  const schedule = () => {
    for (const step of ready()) {
      if (running() >= CONCURRENCY) break;
      if (step.alone && running() > 0) break;
      void run(step).then(schedule);
    }
    if (STEPS.every((step) => isDone(step.name))) finish();
  };
  schedule();
});

const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
process.stdout.write(`\ncheck finished in ${seconds(Date.now() - started)}\n`);
for (const step of STEPS) {
  const { state, ms } = status.get(step.name);
  process.stdout.write(
    `  ${step.name.padEnd(10)} ${state.padEnd(8)} ${state === "skipped" ? "" : seconds(ms)}\n`,
  );
}
// Not the worst code: a step that could not start has a negative one on Windows.
process.exitCode = [...status.values()].every((entry) => entry.state === "passed") ? 0 : 1;
