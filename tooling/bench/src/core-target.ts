import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { HealthResponseSchema } from "@fdash-app/contracts";

/** A root the core serves: its id and the local folder holding its files. */
export interface BenchRoot {
  readonly id: string;
  readonly dir: string;
}

/**
 * How to reach the core under test. `start` launches a command for every core instance the suite
 * needs (the default is the built Node server); `attach` uses a core that is already running.
 */
export type TargetSpec =
  | {
      readonly kind: "start";
      /** argv of the core; run without a shell. */
      readonly command: readonly string[];
      readonly cwd: string;
      readonly port: number;
      readonly extraEnv: Readonly<Record<string, string>>;
      /** Starts on the configuration and state an earlier instance left; otherwise both begin empty. */
      readonly keepState?: boolean;
      /** Gets its standard output, its log, as it comes. */
      readonly onStdout?: (text: string) => void;
      /** Gets its standard error output as it comes. */
      readonly onStderr?: (text: string) => void;
      /** argv of its job worker without the job's argument, for `worker-start`; unknown for another command. */
      readonly worker?: readonly string[];
    }
  | { readonly kind: "attach"; readonly origin: string; readonly pid: number | undefined };

/** One running core. */
export interface CoreInstance {
  readonly origin: string;
  /** The main process, when known: the root of the memory and CPU sampling. */
  readonly pid: number | undefined;
  /** When it was spawned (`performance.now()`), for cold start times. */
  readonly spawnedAt: number;
  /** The end of its standard error output, for error messages. */
  log(): string;
  stop(): Promise<{ stopMs: number; exitCode: number | null }>;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * The environment a started core receives. These are the deployment variables of fdash (README,
 * `fdash.toml` overrides); another core implementation must honour the same ones to run unchanged
 * under this suite (docs/benchmarks.md "Running against another core").
 */
function coreEnvironment(
  configDir: string,
  roots: readonly BenchRoot[],
  port: number,
): Record<string, string> {
  return {
    NODE_ENV: "production",
    FDASH_CONFIG: join(configDir, "fdash.toml"),
    FDASH_ROOTS: roots.map((root) => `${root.id}=${root.dir}:rw`).join(","),
    FDASH_HOST: "127.0.0.1",
    FDASH_PORT: String(port),
    FDASH_LOG_LEVEL: "warn",
  };
}

/** The environment of the suite without fdash's own variables: a shell that has some must not configure a core. */
export function inheritedEnvironment(): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^fdash_/i.test(name)));
}

const nextTurn = () => new Promise<void>((done) => setImmediate(done));

/**
 * Polls `GET /api/v1/health` until it answers 200 with a valid body; answers the build version. It
 * asks again at once: a timer waits up to 16 ms on Windows, as long as a fast core takes to start.
 */
export async function waitForHealth(
  origin: string,
  timeoutMs: number,
  alive: () => boolean,
): Promise<string> {
  const started = performance.now();
  for (;;) {
    if (!alive()) throw new Error("the core exited before it became healthy");
    if (performance.now() - started > timeoutMs)
      throw new Error(`the core was not healthy within ${timeoutMs} ms`);
    const response = await fetch(`${origin}/api/v1/health`).catch(() => undefined);
    if (response?.ok) return HealthResponseSchema.parse(await response.json()).version;
    await nextTurn();
  }
}

/**
 * Starts one core instance with a fresh configuration folder (a first start), unless the state of an
 * earlier one is kept. On POSIX the process gets its own process group so that stopping it also ends every worker it left behind; on Windows
 * the workers end when their link to it disconnects.
 */
export async function startCore(
  spec: Extract<TargetSpec, { kind: "start" }>,
  configDir: string,
  roots: readonly BenchRoot[],
): Promise<CoreInstance> {
  if (spec.keepState !== true) await rm(configDir, { recursive: true, force: true });
  await mkdir(configDir, { recursive: true });
  const [executable, ...args] = spec.command;
  if (executable === undefined) throw new Error("empty core command");
  const spawnedAt = performance.now();
  const child = spawn(executable, args, {
    cwd: spec.cwd,
    // On Windows `detached` only takes the console away, and then every worker opens one of its own:
    // a window on the desktop, a console host in the numbers, and a Ctrl+C typed into it ends the job.
    detached: process.platform !== "win32",
    windowsHide: true,
    stdio: ["ignore", spec.onStdout === undefined ? "ignore" : "pipe", "pipe"],
    env: { ...inheritedEnvironment(), ...coreEnvironment(configDir, roots, spec.port), ...spec.extraEnv },
  });
  if (spec.onStdout !== undefined) child.stdout?.setEncoding("utf8").on("data", spec.onStdout);
  let stderr = "";
  child.stderr?.setEncoding("utf8").on("data", (text: string) => {
    stderr = (stderr + text).slice(-4000);
    spec.onStderr?.(text);
  });
  const exited = new Promise<number | null>((done) => child.once("exit", (code) => done(code)));
  return {
    origin: `http://127.0.0.1:${spec.port}`,
    pid: child.pid,
    spawnedAt,
    log: () => stderr,
    stop: () => stopChild(child, exited, () => stderr),
  };
}

async function stopChild(
  child: ChildProcess,
  exited: Promise<number | null>,
  stderr: () => string,
): Promise<{ stopMs: number; exitCode: number | null }> {
  const started = performance.now();
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  const exitCode = await Promise.race([exited, sleep(10_000).then(() => "timeout" as const)]);
  const stopMs = performance.now() - started;
  // Whatever is left in its process group (a worker that ignored the shutdown) goes too.
  if (child.pid !== undefined) {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // The group is already empty.
    }
  }
  if (exitCode === "timeout") {
    await exited;
    throw new Error(`the core did not exit within 10 s of SIGTERM:\n${stderr()}`);
  }
  return { stopMs, exitCode };
}

/** Starts (or attaches to) a core and waits until it is healthy. */
export async function launch(
  spec: TargetSpec,
  configDir: string,
  roots: readonly BenchRoot[],
  timeoutMs = 60_000,
): Promise<{ instance: CoreInstance; build: string }> {
  if (spec.kind === "attach") {
    const instance: CoreInstance = {
      origin: spec.origin,
      pid: spec.pid,
      spawnedAt: performance.now(),
      log: () => "",
      stop: async () => ({ stopMs: 0, exitCode: null }),
    };
    return { instance, build: await waitForHealth(spec.origin, timeoutMs, () => true) };
  }
  const instance = await startCore(spec, configDir, roots);
  const alive = () => instance.pid !== undefined && processAlive(instance.pid);
  try {
    return { instance, build: await waitForHealth(instance.origin, timeoutMs, alive) };
  } catch (error) {
    await instance.stop().catch(() => undefined);
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n${instance.log()}`);
  }
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
