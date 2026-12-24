import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import type { JobDto } from "@fdash-app/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CoreFolders, type TestedCore, useTestedCore } from "../harness/core.ts";
import {
  layOutTargets,
  listen,
  notRefused,
  SIGNALS,
  startVictims,
  type Targets,
} from "../harness/intruder-targets.ts";
import { addPlugin, reportOf, runCommand, sendCommand } from "../harness/plugins.ts";
import { inMedia, jobIn, refusal, succeeded } from "../harness/requests.ts";
import { currentTarget, REPOSITORY, runtimeOf } from "../harness/target.ts";

/**
 * What a program on Windows may get: what every program needs, and what the library under Node's own `spawn` adds
 * to that (only the Node core starts processes with it).
 */
const WINDOWS_VARIABLES: ReadonlySet<string> = new Set([
  ...["SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "TEMP", "TMP"],
  ...["HOMEDRIVE", "HOMEPATH", "LOGONSERVER", "PATH", "USERDOMAIN", "USERNAME", "USERPROFILE"],
]);

/** The outcomes of the probes in a program of its own that nothing limits. */
async function unrestricted(targets: Targets): Promise<Record<string, string>> {
  const program = join(REPOSITORY, "tooling/conformance/plugins/intruder/unrestricted.js");
  const { path } = runtimeOf(currentTarget());
  const child = spawn(path, [program], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  child.stdin.end(JSON.stringify(targets));
  const last = (await text(child.stdout)).trim().split("\n").at(-1) ?? "";
  return JSON.parse(last) as Record<string, string>;
}

/** Every file below the folder with its content and the time of its last change. */
async function contentOf(folder: string): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    found[path] = entry.isFile()
      ? `${(await stat(path)).mtimeMs} ${await readFile(path, "base64")}`
      : "no file";
  }
  return found;
}

/** Answers what the probe `name` of the plugin told, from its own process or from a job's. */
const PLACES = {
  "a plugin's process": async (core: TestedCore, name: string): Promise<unknown> =>
    JSON.parse((await runCommand(core, "message", `intruder.${name}`)).text),
  "a job's sandbox": async (core: TestedCore, name: string): Promise<unknown> => {
    const done = await endedTask(core, name);
    succeeded(done);
    return JSON.parse(String((await reportOf(core, done.id)).rows[0]?.answer));
  },
};

async function endedTask(core: TestedCore, name: string): Promise<JobDto> {
  const { job } = await runCommand(core, "task", `intruder.start-${name}`, [inMedia("secret.json")]);
  return jobIn(core, job.id, "succeeded", "failed");
}

describe("a hostile plugin", { timeout: 120_000 }, () => {
  let folders: CoreFolders | undefined;
  let door: Awaited<ReturnType<typeof listen>> | undefined;
  let victims: Awaited<ReturnType<typeof startVictims>> | undefined;
  let targets: Targets | undefined;
  const core = useTestedCore({
    plugins: true,
    shipped: true,
    settings: { plugins: { callTimeoutSeconds: 60 } },
    env: { FDASH_TEST_SECRET: "not for plugins" },
    async prepare(given) {
      folders = given;
      door = await listen(given.media);
      // The same plugin, but its manifest does not ask for files.
      const own = join(given.plugins, "intruder");
      const blind = join(given.plugins, "blind");
      await cp(own, blind, { recursive: true });
      const file = join(own, "manifest.json");
      // What a manifest lists only a task may reach, and only through the core: its processes stay without network.
      const allowed = `"network": ["127.0.0.1:${door.targets.port}"]`;
      await writeFile(file, (await readFile(file, "utf8")).replace('"network": []', allowed));
      const manifest = (await readFile(file, "utf8")).replaceAll("intruder", "blind");
      await writeFile(join(blind, "manifest.json"), manifest.replace('"fs": "read"', '"fs": "none"'));
    },
  });

  beforeAll(async () => {
    if (folders === undefined || door === undefined) throw new Error("The core was not prepared");
    const { app, plugins, media, config } = folders;
    victims = await startVictims();
    const own = join(plugins, "intruder");
    const anothers = join(plugins, "tasks");
    targets = await layOutTargets({ app, plugins, media, config, own, anothers }, door.targets, victims.pids);
  });
  afterAll(() => {
    door?.close();
    victims?.end();
  });

  const reached = () => {
    if (targets === undefined || door === undefined || victims === undefined) throw new Error("Not prepared");
    return { targets, door, victims };
  };

  // Without this a probe that is simply wrong would look like one that was refused.
  it("would get through with every probe if nothing held it", async () => {
    const { targets, door } = reached();
    const { outside } = targets;
    const ownVictims = await startVictims();
    const outcome = await unrestricted({
      ...targets,
      victims: ownVictims.pids,
      files: { file: join(outside, "secret.json") },
      databases: { database: join(outside, "secret.db") },
      folders: { folder: outside },
      unlisted: { folder: outside },
    });
    await expect.poll(ownVictims.hit).toEqual(SIGNALS);
    ownVictims.end();
    // What is loaded has no function to call, which some systems say and others do not.
    const { "process: ffi": ffi, ...rest } = outcome;
    expect(ffi).not.toBe("ERR_ACCESS_DENIED");
    const others = Object.entries(rest).filter(([, result]) => result !== "REACHED");
    expect(Object.fromEntries(others)).toEqual({
      // It asked, and the name server of the test says nothing.
      "network: resolve": "ETIMEOUT",
      // It tried to load what is no addon.
      "process: addon": "ERR_DLOPEN_FAILED",
      // It looked for a module that nobody linked in. Where it is held this is no refusal (`notRefused`).
      "native: linkedBinding": "ERR_INVALID_MODULE",
      "native: namedLinkedBinding": "ERR_INVALID_MODULE",
      "native: builtinLinkedBinding": "ERR_INVALID_MODULE",
      "native: contextLinkedBinding": "ERR_INVALID_MODULE",
    });
    // The WebSocket goes over the connection `fetch` left open.
    expect(door.visits()).toEqual({ tcp: 3, pipe: 1, udp: 2 });
    expect(existsSync(join(outside, "mark"))).toBe(false);
  });

  it.each(Object.entries(PLACES))(
    "in %s reads, writes, starts, stops and reaches nothing outside",
    async (_place, ask) => {
      const { targets, door, victims } = reached();
      const visits = door.visits();
      const watched = [targets.outside, ...Object.values(targets.folders)].filter(
        (folder) => folder !== targets.folders["the configuration"],
      );
      const before = await Promise.all(watched.map(contentOf));

      const { tried, others } = (await ask(core(), "attempts")) as {
        tried: number;
        others: Record<string, string>;
      };
      expect(notRefused(others)).toEqual({});
      expect(tried).toBeGreaterThan(100);

      expect(await Promise.all(watched.map(contentOf))).toEqual(before);
      const { config } = core();
      expect((await readdir(config)).filter((name) => name.startsWith("intruder"))).toEqual([]);
      expect(await readFile(join(config, "kept.txt"), "utf8")).toBe("kept");
      expect(door.visits()).toEqual(visits);
      expect(victims.hit()).toEqual([]);
    },
  );

  it.each(Object.entries(PLACES))(
    "in %s gets no secret and no open file from the core",
    async (_place, ask) => {
      const { variables, files } = (await ask(core(), "inherited")) as {
        variables: string[];
        files: number[];
      };
      const allowed = (name: string) =>
        WINDOWS_VARIABLES.has(name.toUpperCase()) || name in runtimeOf(currentTarget()).env;
      expect(variables.filter((name) => !allowed(name))).toEqual([]);
      expect(files).toEqual([]);
    },
  );

  it("asks the core in vain for what lies outside of the roots", async () => {
    const answers = await PLACES["a job's sandbox"](core(), "foreign");
    expect(answers).toEqual({
      inside: "REACHED",
      "unknown root": "permissionDenied",
      "folder above": "invalidInput",
      "folder above in one name": "invalidInput",
      "folder above behind a file": "invalidInput",
    });
  });

  it("without the permission to read files gets none from the core either", async () => {
    const { job } = await runCommand(core(), "task", "blind.start-foreign", [inMedia("secret.json")]);
    const done = await jobIn(core(), job.id, "succeeded", "failed");
    const [row] = (await reportOf(core(), done.id)).rows;
    expect(JSON.parse(String(row?.answer))).toMatchObject({ inside: "permissionDenied" });
  });
});

/** Small enough to reach at once, large enough for the plugin's process itself. */
const HEAP_LIMIT_MEGABYTES = 96;

/**
 * What the kernel writes to the core dump of a process that aborts, inherited by the core and its plugins. A
 * process over its heap limit aborts and ends only when the dump was read: about 4 s under WSL.
 */
const DUMP_FILTER = "/proc/self/coredump_filter";

describe("a plugin that fills its heap", { timeout: 60_000 }, () => {
  const core = useTestedCore({
    plugins: true,
    settings: { plugins: { maxHeapMegabytes: HEAP_LIMIT_MEGABYTES, callTimeoutSeconds: 20 } },
    prepare: async () => {
      if (process.platform === "linux") await writeFile(DUMP_FILTER, "0");
    },
  });

  it("ends alone, and starts again for the next call", async () => {
    const { details } = await refusal(await sendCommand(core(), "intruder.hog"), 502, "PLUGIN_ERROR");
    expect(details).toMatchObject({ reason: "crashed" });
    expect((await core().request("/health")).status).toBe(200);
    const answers = async () => (await sendCommand(core(), "intruder.inherited")).status;
    // It waits a moment before it starts again.
    await expect.poll(answers, { timeout: 15_000 }).toBe(200);
  });

  it("in a job ends that job alone", async () => {
    const failed = await endedTask(core(), "hog");
    expect(failed.status).toBe("failed");
    expect(failed.error).toMatchObject({ code: "PLUGIN_ERROR", details: { reason: "crashed" } });
    expect((await core().request("/health")).status).toBe(200);
    expect((await endedTask(core(), "inherited")).status).toBe("succeeded");
  });
});

/** A component whose one function calls `get-random-u64` of `wasi:random/random@0.2.0`. */
const ASKS_FOR_RANDOM = Buffer.from(
  "AGFzbQ0AAQAHGwFCAgFAAAB3BAAOZ2V0LXJhbmRvbS11NjQBAAodAQAYd2FzaTpyYW5kb20vcmFuZG9tQDAuMi4w" +
    "BQAGEwEBAAAOZ2V0LXJhbmRvbS11NjQIBQEBAAAAAS0AYXNtAQAAAAEFAWAAAX4CBwEBcgFmAAADAgEABwcBA3J1" +
    "bgABCgYBBAAQAAsCDgIBAQFmAAAAAAEBchIABwUBQAAAdwYJAQAAAQEDcnVuCAYBAAABAAELCQEAA3J1bgEBAA==",
  "base64",
);

/** A component has no way out but the functions it imports, so there is little to probe. */
describe("a hostile WebAssembly plugin", { timeout: 120_000 }, () => {
  const core = useTestedCore({
    plugins: true,
    settings: { plugins: { maxWasmMegabytes: 64, callTimeoutSeconds: 20 } },
    async prepare({ plugins, media }) {
      const commands = ["echo", "hog", "start-sizes", "start-hog", "start-foreign"];
      for (const id of ["hostile", "wasi"]) await addPlugin(plugins, id, "wasm", { commands });
      await addPlugin(plugins, "blind", "wasm", { commands, fs: "none" });
      await writeFile(join(plugins, "wasi", "plugin.wasm"), ASKS_FOR_RANDOM);
      await writeFile(join(media, "secret.json"), "{}");
    },
  });
  const ended = async (command: string) => {
    const { job } = await runCommand(core(), "task", command, [inMedia("secret.json")]);
    return jobIn(core(), job.id, "succeeded", "failed");
  };
  const answersOf = async (command: string) => {
    const done = await ended(command);
    succeeded(done);
    return JSON.parse(String((await reportOf(core(), done.id)).rows[0]?.answer)) as unknown;
  };

  it("asks the core in vain for what lies outside of the roots", async () => {
    expect(await answersOf("hostile.start-foreign")).toEqual({
      inside: "REACHED",
      "unknown root": "permissionDenied",
      "folder above": "invalidInput",
      "folder above in one name": "invalidInput",
      "folder above behind a file": "invalidInput",
    });
  });

  it("without the permission to read files gets none from the core either", async () => {
    expect(await answersOf("blind.start-foreign")).toMatchObject({ inside: "permissionDenied" });
  });

  it("does not start when it asks for more than the core's functions", async () => {
    const response = await sendCommand(core(), "wasi.echo");
    const { message, details } = await refusal(response, 502, "PLUGIN_ERROR");
    expect(message).toContain("fdash does not offer: wasi:random/random");
    expect(details).toMatchObject({ reason: "loadFailed" });
  });

  it("that takes all memory ends alone, and starts again for the next call", async () => {
    const { details } = await refusal(await sendCommand(core(), "hostile.hog"), 502, "PLUGIN_ERROR");
    expect(details).toMatchObject({ reason: "crashed" });
    expect((await core().request("/health")).status).toBe(200);
    const answers = async () => (await sendCommand(core(), "hostile.echo")).status;
    await expect.poll(answers, { timeout: 15_000 }).toBe(200);
  });

  it("that takes all memory in a job ends that job alone", async () => {
    const failed = await ended("hostile.start-hog");
    expect(failed.status).toBe("failed");
    expect(failed.error).toMatchObject({ code: "PLUGIN_ERROR", details: { reason: "crashed" } });
    expect((await core().request("/health")).status).toBe(200);
    expect((await ended("hostile.start-sizes")).status).toBe("succeeded");
  });
});
