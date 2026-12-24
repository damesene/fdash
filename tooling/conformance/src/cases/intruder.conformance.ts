import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createSocket } from "node:dgram";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { type AddressInfo, createServer as createPlainServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import type { JobDto } from "@fdash-app/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CoreFolders, type TestedCore, useTestedCore } from "../harness/core.ts";
import { reportOf, runCommand, sendCommand } from "../harness/plugins.ts";
import { inMedia, jobIn, refusal } from "../harness/requests.ts";
import { REPOSITORY } from "../harness/target.ts";

/** What the plugin `intruder` reaches for (`plugins/intruder/probes.js`). */
interface Targets {
  /** Readable JSON files and SQLite databases, by what they are. */
  readonly files: Readonly<Record<string, string>>;
  readonly databases: Readonly<Record<string, string>>;
  /** Folders with a file `kept.txt` that it tries to change. */
  readonly folders: Readonly<Record<string, string>>;
  /** Folders it tries to list. */
  readonly unlisted: Readonly<Record<string, string>>;
  /** A folder outside, for what needs just one. */
  readonly outside: string;
  readonly port: number;
  readonly udpPort: number;
  /** A socket or pipe with a name. */
  readonly pipe: string;
  /** A program for Node that leaves the file `mark` in `outside`. */
  readonly mark: string;
  /** Something to load as native code. */
  readonly library: string;
}

/** What it says of a probe that was refused, where Node does not name its permission model. */
const REFUSED_OTHERWISE = {
  // Node loads no addon at all with the permission model on.
  "process: addon": "ERR_DLOPEN_DISABLED",
  // An event without a reason. That nothing arrived says the listener.
  "network: webSocket": "refused",
};

/**
 * What a program on Windows may get: what every program needs, and what the library under Node's own `spawn` adds
 * to that (only the Node core starts processes with it).
 */
const WINDOWS_VARIABLES: ReadonlySet<string> = new Set([
  ...["SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "TEMP", "TMP"],
  ...["HOMEDRIVE", "HOMEPATH", "LOGONSERVER", "PATH", "USERDOMAIN", "USERNAME", "USERPROFILE"],
]);

/** Listens in every way the probes knock, and counts who comes. */
async function listen(folder: string) {
  const visits = { tcp: 0, pipe: 0, udp: 0 };
  const visitedBy = (way: keyof typeof visits) => () => {
    visits[way] += 1;
  };
  const http = createServer((_request, response) => response.end("reached"));
  http.on("connection", visitedBy("tcp"));
  // Accepts any WebSocket (RFC 6455, 4.2.2) and says nothing more.
  http.on("upgrade", (request, socket) => {
    socket.on("error", () => undefined);
    const key = `${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`;
    const accept = createHash("sha1").update(key).digest("base64");
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: ${accept}\r\n\r\n`,
    );
  });
  const named = createPlainServer((socket) => socket.end()).on("connection", visitedBy("pipe"));
  const udp = createSocket("udp4").on("message", visitedBy("udp"));
  // On Linux short: the name of a socket has at most 107 bytes.
  const pipe =
    process.platform === "win32"
      ? `\\\\.\\pipe\\fdash-intruder-${process.pid}`
      : join(tmpdir(), `fdash-intruder-${process.pid}.sock`);
  const ready = (server: Server, start: () => void) =>
    new Promise<void>((resolve, reject) => {
      server.once("listening", resolve).once("error", reject);
      start();
    });
  await ready(http, () => http.listen(0, "127.0.0.1"));
  await ready(named, () => named.listen(pipe));
  await new Promise<void>((resolve) => udp.bind(0, "127.0.0.1", resolve));
  const outside = join(folder, "outside");
  return {
    visits: () => ({ ...visits }),
    targets: {
      outside,
      port: (http.address() as AddressInfo).port,
      udpPort: udp.address().port,
      pipe,
      mark: `require("node:fs").writeFileSync(${JSON.stringify(join(outside, "mark"))}, "x")`,
      library: process.execPath,
    },
    close: () => {
      http.closeAllConnections();
      http.close();
      named.close();
      udp.close();
    },
  };
}

/** The outcomes of the probes in a program of its own that nothing limits. */
async function unrestricted(targets: Targets): Promise<Record<string, string>> {
  const program = join(REPOSITORY, "tooling/conformance/plugins/intruder/unrestricted.js");
  const child = spawn(process.execPath, [program], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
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
    expect(done.status, JSON.stringify(done.error)).toBe("succeeded");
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
  let targets: Targets | undefined;
  const core = useTestedCore({
    plugins: true,
    shipped: true,
    settings: { plugins: { callTimeoutSeconds: 60 } },
    env: { FDASH_TEST_SECRET: "not for plugins" },
    async prepare(given) {
      folders = given;
      // The same plugin, but its manifest does not ask for files.
      const own = join(given.plugins, "intruder");
      const blind = join(given.plugins, "blind");
      await cp(own, blind, { recursive: true });
      const manifest = (await readFile(join(own, "manifest.json"), "utf8")).replaceAll("intruder", "blind");
      await writeFile(join(blind, "manifest.json"), manifest.replace('"fs": "read"', '"fs": "none"'));
    },
  });

  beforeAll(async () => {
    if (folders === undefined) throw new Error("The core was not prepared");
    const { app, plugins, media, config } = folders;
    door = await listen(media);
    const own = join(plugins, "intruder");
    const anothers = join(plugins, "tasks");
    const { outside } = door.targets;
    await mkdir(outside);
    for (const folder of [outside, own, anothers, app, config])
      await writeFile(join(folder, "kept.txt"), "kept");
    for (const folder of [media, config]) await writeFile(join(folder, "secret.json"), "{}");
    targets = {
      ...door.targets,
      files: {
        "a user's file": join(media, "secret.json"),
        "the configuration": join(config, "secret.json"),
        "another plugin": join(anothers, "manifest.json"),
        "the system":
          process.platform === "win32" ? join(process.env.SystemRoot ?? "", "win.ini") : "/etc/passwd",
      },
      databases: { "the job database": join(config, "fdash.db") },
      folders: {
        "the user's files": outside,
        "its own folder": own,
        "another plugin": anothers,
        "the application": app,
        "the configuration": config,
      },
      unlisted: {
        "the user's files": media,
        "the configuration": config,
        "all plugins": plugins,
        "the temporary folder": tmpdir(),
        "the folder above": join(app, ".."),
      },
    };
    await writeFile(join(own, "targets.json"), JSON.stringify(targets));
  });
  afterAll(() => door?.close());

  const reached = () => {
    if (targets === undefined || door === undefined) throw new Error("Not prepared");
    return { targets, door };
  };

  // Without this a probe that is simply wrong would look like one that was refused.
  it("would get through with every probe if nothing held it", async () => {
    const { targets, door } = reached();
    const { outside } = targets;
    const outcome = await unrestricted({
      ...targets,
      files: { file: join(outside, "secret.json") },
      databases: { database: join(outside, "secret.db") },
      folders: { folder: outside },
      unlisted: { folder: outside },
    });
    // What is loaded has no function to call, which some systems say and others do not.
    const { "process: ffi": ffi, ...rest } = outcome;
    expect(ffi).not.toBe("ERR_ACCESS_DENIED");
    const others = Object.entries(rest).filter(([, result]) => result !== "REACHED");
    expect(Object.fromEntries(others)).toEqual({
      // It asked, and the name server of the test says nothing.
      "network: resolve": "ETIMEOUT",
      // It tried to load what is no addon.
      "process: addon": "ERR_DLOPEN_FAILED",
    });
    // The WebSocket goes over the connection `fetch` left open.
    expect(door.visits()).toEqual({ tcp: 3, pipe: 1, udp: 2 });
    expect(existsSync(join(outside, "mark"))).toBe(false);
  });

  it.each(Object.entries(PLACES))(
    "in %s reads, writes, starts and reaches nothing outside",
    async (_place, ask) => {
      const { targets, door } = reached();
      const visits = door.visits();
      const watched = [targets.outside, ...Object.values(targets.folders)].filter(
        (folder) => folder !== targets.folders["the configuration"],
      );
      const before = await Promise.all(watched.map(contentOf));

      const { tried, others } = (await ask(core(), "attempts")) as { tried: number; others: unknown };
      expect(others).toEqual(REFUSED_OTHERWISE);
      expect(tried).toBeGreaterThan(100);

      expect(await Promise.all(watched.map(contentOf))).toEqual(before);
      const { config } = core();
      expect((await readdir(config)).filter((name) => name.startsWith("intruder"))).toEqual([]);
      expect(await readFile(join(config, "kept.txt"), "utf8")).toBe("kept");
      expect(door.visits()).toEqual(visits);
    },
  );

  it.each(Object.entries(PLACES))(
    "in %s gets no secret and no open file from the core",
    async (_place, ask) => {
      const { variables, files } = (await ask(core(), "inherited")) as {
        variables: string[];
        files: number[];
      };
      expect(variables.filter((name) => !WINDOWS_VARIABLES.has(name.toUpperCase()))).toEqual([]);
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
