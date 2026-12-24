import { spawn } from "node:child_process";
import { once } from "node:events";
import type { Readable } from "node:stream";
import { LinkFrameDecoder, WorkerToSupervisorSchema } from "@fdash-app/contracts";
import type { TargetSpec } from "../core-target.ts";
import type { Repeats } from "../options.ts";
import type { ScenarioResult } from "../result-schema.ts";
import { metricsOf } from "../runner.ts";
import type { RepetitionValues } from "../scenario.ts";

const UNITS = { firstMessageMs: "ms" };
const TIMEOUT_MS = 30_000;

/**
 * The start of a job worker alone, which every job pays for: from starting the process, as the Rust
 * core does (the link is its stdin and stdout, ADR-0014), to its first message, `ready`.
 */
export async function runWorkerStart(target: TargetSpec, repeats: Repeats): Promise<ScenarioResult> {
  const worker = target.kind === "start" ? target.worker : undefined;
  const base = {
    id: "worker-start",
    title: "Start of a job worker to its first message",
    warmup: repeats.warmup,
    repetitions: repeats.workerStarts,
    parameters: {},
  };
  if (worker === undefined)
    return {
      ...base,
      status: "unsupported",
      reason: "the core's worker is not known",
      wallMs: 0,
      metrics: {},
    };
  const started = performance.now();
  const measured: RepetitionValues[] = [];
  let reason: string | undefined;
  try {
    for (let index = 0; index < repeats.warmup + repeats.workerStarts; index += 1) {
      const firstMessageMs = await startOnce(worker, index);
      if (index >= repeats.warmup) measured.push({ firstMessageMs });
    }
  } catch (error) {
    reason = error instanceof Error ? error.message : String(error);
  }
  return {
    ...base,
    status: reason === undefined ? "ok" : "failed",
    ...(reason === undefined ? {} : { reason }),
    wallMs: performance.now() - started,
    metrics: metricsOf(UNITS, measured),
  };
}

async function startOnce([executable, ...args]: readonly string[], index: number): Promise<number> {
  if (executable === undefined) throw new Error("empty worker command");
  const started = performance.now();
  const child = spawn(executable, [...args, `--fdash-job=bench-${index}`], {
    windowsHide: true,
    stdio: ["pipe", "pipe", "inherit"],
    env: systemEnvironment(),
  });
  const exited = once(child, "exit");
  const timer = setTimeout(() => child.kill("SIGKILL"), TIMEOUT_MS);
  try {
    const first = await Promise.race([
      firstMessage(child.stdout).then((message) => ({ message, at: performance.now() })),
      exited.then(([code]) => {
        throw new Error(`the worker ended with ${String(code)} before its first message`);
      }),
    ]);
    const { type } = WorkerToSupervisorSchema.parse(first.message);
    if (type !== "ready") throw new Error(`the worker's first message was '${type}', not 'ready'`);
    return first.at - started;
  } finally {
    clearTimeout(timer);
    // It has no job yet, so nothing is lost; the next start must not share the machine with its end.
    child.kill("SIGKILL");
    await exited;
  }
}

function firstMessage(link: Readable): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const parts: Uint8Array[] = [];
    const other = (): void => reject(new Error("the worker's link does not begin with a message"));
    const decoder = new LinkFrameDecoder({
      message: (bytes, last) => {
        parts.push(bytes);
        if (last) resolve(JSON.parse(Buffer.concat(parts).toString()));
      },
      data: other,
      end: other,
      abort: other,
      credit: other,
      close: other,
      invalid: (reason) => reject(new Error(`the worker broke its link: ${reason}`)),
    });
    link.on("data", (chunk: Buffer) => decoder.push(chunk));
  });
}

/** What a core gives its worker: nothing, but on Windows what every process there needs. */
function systemEnvironment(): Record<string, string | undefined> {
  if (process.platform !== "win32") return {};
  const { SystemRoot, SystemDrive, windir, TEMP, TMP } = process.env;
  return { SystemRoot, SystemDrive, windir, TEMP, TMP };
}
