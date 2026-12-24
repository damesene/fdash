import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ExecutableCopies } from "./executable-copies.ts";

const SUPERVISE = fileURLToPath(new URL("./supervise.ts", import.meta.url));
const TEMP = fileURLToPath(new URL("../../../.test-tmp/", import.meta.url));
/** Does what `besides` says, then says its process id (so it is ready by then) and runs until it is ended. */
const server = (besides = "") => `${besides}; console.log(process.pid); setInterval(() => {}, 1000);`;

let supervisor: ChildProcess | undefined;
const servers: number[] = [];

function supervise(script: string): AsyncIterator<string> {
  supervisor = spawn(process.execPath, [SUPERVISE, process.execPath, "-e", script], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const { stdout } = supervisor;
  if (stdout === null) throw new Error("no output");
  return createInterface({ input: stdout })[Symbol.asyncIterator]();
}

/** The process id the next server says. */
async function nextServer(lines: AsyncIterator<string>): Promise<number> {
  for (;;) {
    const line = await lines.next();
    if (line.done === true) throw new Error("the supervisor ended");
    if (!/^\d+$/.test(line.value)) continue;
    servers.push(Number(line.value));
    return Number(line.value);
  }
}

function runs(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

afterEach(() => {
  supervisor?.kill("SIGKILL");
  for (const pid of servers.splice(0)) if (runs(pid)) process.kill(pid, "SIGKILL");
});

describe("supervise", () => {
  it("leaves no server behind when it is killed", async () => {
    const pid = await nextServer(supervise(server()));
    expect(runs(pid)).toBe(true);
    supervisor?.kill("SIGKILL");
    await expect.poll(() => runs(pid), { timeout: 10_000 }).toBe(false);
  });

  it.skipIf(process.platform === "win32")(
    "lets the server end by itself when it is asked to end",
    async () => {
      const script = server("process.on('SIGTERM', () => setTimeout(() => process.exit(7), 50))");
      await nextServer(supervise(script));
      supervisor?.kill("SIGTERM");
      if (supervisor !== undefined) expect(await once(supervisor, "exit")).toEqual([7, null]);
    },
  );

  it("starts the server again after exit code 75 and ends with any other", async () => {
    const folder = await mkdtemp(join(await tempFolder(), "supervise-"));
    const flag = JSON.stringify(join(folder, "restarted"));
    const script = `console.log(process.pid); const fs = require("node:fs");
      if (fs.existsSync(${flag})) process.exitCode = 3;
      else { fs.writeFileSync(${flag}, ""); process.exitCode = 75; }`;
    const lines = supervise(script);
    const ended = supervisor === undefined ? undefined : once(supervisor, "exit");
    const first = await nextServer(lines);
    expect(await nextServer(lines)).not.toBe(first);
    expect(await ended).toEqual([3, null]);
    await rm(folder, { recursive: true });
  });
});

async function tempFolder(): Promise<string> {
  await mkdir(TEMP, { recursive: true });
  return TEMP;
}

describe("ExecutableCopies", () => {
  let folder = "";
  beforeEach(async () => {
    folder = await mkdtemp(join(await tempFolder(), "copies-"));
  });
  afterEach(() => rm(folder, { recursive: true }));

  it("keeps the running copy beside the new one and removes older ones", async () => {
    const executable = join(folder, "built");
    await writeFile(executable, "x");
    const taken = join(folder, "dev");
    await mkdir(taken);
    // Of a session that has ended (no process has this number), and a file that is none of ours.
    await writeFile(join(taken, "fdash-server-999999999-1"), "old");
    await writeFile(join(taken, "notes.txt"), "mine");
    const copies = new ExecutableCopies(taken);
    expect(() => copies.latest).toThrow("Nothing was built yet");

    await copies.take(executable);
    const first = copies.latest;
    await copies.take(executable);
    const names = await readdir(taken);
    expect(names).toHaveLength(3);
    expect(names).toContain("notes.txt");
    await copies.take(executable);
    expect((await readdir(taken)).map((name) => join(taken, name))).not.toContain(first);
  });
});
