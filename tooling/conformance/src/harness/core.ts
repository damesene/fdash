import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { type CoreInstance, launch } from "@fdash-app/bench/core-target";
import { freePort } from "@fdash-app/bench/free-port";
import { API_PREFIX } from "@fdash-app/contracts";
import { afterAll, beforeAll } from "vitest";
import { currentTarget, REPOSITORY, serverCommand } from "./target.ts";

/** The version every core of the suite is told to be. */
export const TEST_VERSION = "0.0.0-conformance";

/** A running core with one writable root `media`, in a folder of its own. */
export interface TestedCore {
  readonly origin: string;
  /** The folder of the root `media`. */
  readonly media: string;
  /** A request to a path of the API (`/health`), as any client would send it. */
  request(path: string, init?: RequestInit): Promise<Response>;
  /**
   * Ends the core as a service manager does and answers its exit code; `null` when it was killed. A
   * second call answers the same.
   */
  stop(): Promise<number | null>;
}

/**
 * One core for the cases of a file: starts it before them and ends it after them. Call it in `describe`
 * and the answer in a case.
 */
export function useTestedCore(): () => TestedCore {
  let core: TestedCore | undefined;
  beforeAll(async () => {
    core = await startTestedCore();
  });
  afterAll(async () => {
    await core?.stop();
  });
  return () => {
    if (core === undefined) throw new Error("The core runs only while the cases do");
    return core;
  };
}

/** Starts the core of this run with a fresh configuration and waits until it is healthy. */
async function startTestedCore(): Promise<TestedCore> {
  const parent = join(REPOSITORY, ".test-tmp");
  await mkdir(parent, { recursive: true });
  const folder = await mkdtemp(join(parent, "conformance-"));
  const media = join(folder, "media");
  await mkdir(media);
  const { command, env } = serverCommand(currentTarget());
  const extraEnv = { ...env, FDASH_VERSION: TEST_VERSION };
  const port = await freePort();
  let instance: CoreInstance;
  try {
    const spec = { kind: "start", command, cwd: REPOSITORY, port, extraEnv } as const;
    ({ instance } = await launch(spec, join(folder, "config"), [{ id: "media", dir: media }]));
  } catch (error) {
    await removeFolder(folder);
    throw error;
  }
  const end = async () => {
    try {
      return (await instance.stop()).exitCode;
    } finally {
      await removeFolder(folder);
    }
  };
  let ended: Promise<number | null> | undefined;
  return {
    origin: instance.origin,
    media,
    request: (path, init) => fetch(`${instance.origin}${API_PREFIX}${path}`, init),
    stop: () => {
      ended ??= end();
      return ended;
    },
  };
}

/** On Windows a process that has just ended may hold its files for a moment. */
const removeFolder = (folder: string) =>
  rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
