import { spawn as spawnProcess } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { IncomingBinaryStream, ManagedProcess } from "@fdash-app/application";
import { MAX_BUFFERED_BYTES } from "@fdash-app/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { ForkProcessLauncher, permissionArgs } from "./fork-process-launcher.ts";

/**
 * Probe (ADR-0002): real child processes. Verifies the IPC channel, killing a whole process group
 * and that a detached worker exits when its parent dies.
 *
 * Only process groups started by this test are signalled, through their `ManagedProcess`. Fixtures
 * end by themselves after 15 s, so a failing test leaves nothing behind.
 */

const fixtures = fileURLToPath(new URL("../../test-fixtures/", import.meta.url));
/** Those that the tests of the Rust core use as well. */
const sharedFixtures = fileURLToPath(
  new URL("../../../../rust/crates/adapters/tests/fixtures/", import.meta.url),
);
const launcher = new ForkProcessLauncher();
const started: ManagedProcess[] = [];

interface Message {
  readonly type: string;
  readonly pid?: number;
  readonly message?: unknown;
  readonly keys?: readonly string[];
}

/** Signal 0 only checks existence; it never affects the process. */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(predicate: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Condition not met within ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function nextMessage(child: ManagedProcess, type: string): Promise<Message> {
  return new Promise((resolve) => {
    child.onMessage((raw) => {
      const message = raw as Message;
      if (message.type === type) resolve(message);
    });
  });
}

function exited(child: ManagedProcess): Promise<{ code: number | null; signal: string | null }> {
  return new Promise((resolve) => child.onExit((code, signal) => resolve({ code, signal })));
}

function spawn(entry: string, folder = fixtures): ManagedProcess {
  const child = launcher.spawn({ entry: join(folder, entry) });
  started.push(child);
  return child;
}

afterEach(() => {
  for (const child of started.splice(0)) child.kill("SIGKILL");
});

describe("ForkProcessLauncher (probe)", () => {
  it("exchanges messages over IPC and the child exits when the channel disconnects", async () => {
    const child = spawn("echo-child.mjs", sharedFixtures);
    await nextMessage(child, "ready");
    const echo = nextMessage(child, "echo");
    expect(child.send({ hello: "worker" })).toBe(true);
    expect((await echo).message).toEqual({ hello: "worker" });
    const exit = exited(child);
    child.close();
    expect(await exit).toEqual({ code: 0, signal: null });
    expect(child.send({ late: true })).toBe(false);
  });

  it("starts an entry that is no module as a program on the same link", async () => {
    const child = launcher.spawn({ entry: process.execPath, args: [join(sharedFixtures, "echo-child.mjs")] });
    started.push(child);
    await nextMessage(child, "ready");
    const echo = nextMessage(child, "echo");
    child.send({ hello: "program" });
    expect((await echo).message).toEqual({ hello: "program" });
    const exit = exited(child);
    child.close();
    expect(await exit).toEqual({ code: 0, signal: null });
  });

  it("a child that closes its transport ends by itself, binary pipes included", async () => {
    const child = spawn("closing-peer.mjs", sharedFixtures);
    await nextMessage(child, "ready");
    const last = nextMessage(child, "last");
    const exit = exited(child);
    child.send({ type: "finish" });
    await last;
    // The child's pending read on its binary input pipe ends only when the parent's end closes.
    expect(await exit).toEqual({ code: 0, signal: null });
  });

  it("tells the end of a child only after its last messages", async () => {
    const child = spawn("last-words.mjs");
    const words: unknown[] = [];
    child.onMessage((message) => words.push(message));
    const exit = exited(child);
    // Both the messages and the end are there when this process looks again.
    const until = Date.now() + 1_000;
    while (Date.now() < until);
    expect(await exit).toEqual({ code: 0, signal: null });
    expect(words).toHaveLength(50);
  });

  // The parent reads nothing above 8 MiB that is unread, which must not cost the end of a stream whose
  // sender has finished and gone: a download over a slow connection.
  it("gives a reader slower than the child the end of a finished stream", async () => {
    const child = spawn("binary-peer.mjs", sharedFixtures);
    const arriving = new Promise<IncomingBinaryStream>((resolve) => child.onStream(resolve));
    await nextMessage(child, "ready");
    const gone = Promise.all([exited(child), new Promise<void>((resolve) => child.onDisconnect(resolve))]);
    // The last part fits into the pipe, so that the child can end while nobody reads.
    const bytes = MAX_BUFFERED_BYTES + (1 << 15);
    child.send({ type: "sendAndExit", bytes });
    const stream = await arriving;
    expect((await gone)[0]).toEqual({ code: 0, signal: null });
    let read = 0;
    for await (const chunk of stream) read += chunk.length;
    expect(read).toBe(bytes);
  });

  /** Variables Windows programs need to start; libuv adds them to any environment it is given. */
  const WINDOWS_REQUIRED = [
    "HOMEDRIVE",
    "HOMEPATH",
    "LOGONSERVER",
    "PATH",
    "SYSTEMDRIVE",
    "SYSTEMROOT",
    "TEMP",
    "TMP",
    "USERDOMAIN",
    "USERNAME",
    "USERPROFILE",
    "WINDIR",
  ];

  it("gives the child only the environment in the spec, nothing inherited", async () => {
    const child = launcher.spawn({
      entry: join(sharedFixtures, "echo-child.mjs"),
      env: { FDASH_PROBE: "1" },
    });
    started.push(child);
    await nextMessage(child, "ready");
    const reply = nextMessage(child, "env");
    child.send({ type: "env" });
    const keys = (await reply).keys ?? [];
    expect(keys).toContain("FDASH_PROBE");
    if (process.platform === "win32") {
      const extra = keys.map((key) => key.toUpperCase()).filter((key) => !WINDOWS_REQUIRED.includes(key));
      expect(extra).toEqual(["FDASH_PROBE"]);
    } else {
      expect(keys).not.toContain("PATH");
      expect(keys).not.toContain("HOME");
    }
  });

  // Windows has no process groups; there libuv ties the children of a Node process to its life.
  it("kills the whole process group, including grandchildren", async () => {
    const child = spawn("echo-child.mjs", sharedFixtures);
    await nextMessage(child, "ready");
    const grandchildMessage = nextMessage(child, "grandchild");
    child.send({ type: "spawnGrandchild" });
    const grandchildPid = (await grandchildMessage).pid ?? -1;
    expect(isAlive(grandchildPid)).toBe(true);
    const exit = exited(child);
    child.kill("SIGTERM");
    expect((await exit).signal).toBe("SIGTERM");
    await waitFor(() => !isAlive(grandchildPid), 3000);
  });

  it("a detached worker exits by itself when its parent is killed", async () => {
    const parent = spawn("intermediate.mjs");
    const workerPid = (await nextMessage(parent, "worker")).pid ?? -1;
    expect(isAlive(workerPid)).toBe(true);
    // The worker lives in its own process group, so killing the parent's group leaves it running
    // unless it reacts to the disconnect of its IPC channel.
    parent.kill("SIGKILL");
    await waitFor(() => !isAlive(workerPid), 5000);
  });

  // Only Windows opens a console for a child whose parent has none.
  it.skipIf(process.platform !== "win32")(
    "opens no console window when the parent has no console",
    { timeout: 30_000 },
    async () => {
      const report = await new Promise<string>((resolve, reject) => {
        // `detached` starts it without a console.
        const parent = spawnProcess(process.execPath, [join(fixtures, "console-less-parent.mjs")], {
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let stdout = "";
        let stderr = "";
        parent.stdout.on("data", (chunk: Buffer) => {
          stdout += chunk.toString("utf8");
        });
        parent.stderr.on("data", (chunk: Buffer) => {
          stderr += chunk.toString("utf8");
        });
        parent.once("error", reject);
        parent.once("close", (code) => {
          if (code === 0 && stdout !== "") resolve(stdout);
          else reject(new Error(`the console probe ended with code ${code} and no report:\n${stderr}`));
        });
      });
      expect(JSON.parse(report)).toEqual({ kind: "ConsoleWindowClass", visible: false });
    },
  );

  it("reports an exit listener registered after the exit immediately", async () => {
    const child = spawn("echo-child.mjs", sharedFixtures);
    await nextMessage(child, "ready");
    const exit = exited(child);
    child.close();
    await exit;
    const late = await exited(child);
    expect(late.code).toBe(0);
  });

  it("reports the exit after everything the process sent, also when this process was busy", async () => {
    // Few enough to fit into the link while nobody reads it.
    const WORDS = 50;
    const dir = createTempDir("last-words");
    try {
      const child = spawn("last-words-child.mjs");
      await nextMessage(child, "ready");
      const heard: string[] = [];
      child.onMessage((message) => heard.push((message as Message).type));
      const exit = exited(child).then(() => heard.push("exit"));
      const marker = join(dir.path, "sent");
      child.send({ marker, words: WORDS });
      // Nothing here is read while this process sleeps: the messages and the exit wait together.
      await new Promise((resolve) => setImmediate(resolve));
      const pause = new Int32Array(new SharedArrayBuffer(4));
      for (let tries = 0; !existsSync(marker) && tries < 1000; tries += 1) Atomics.wait(pause, 0, 0, 10);
      expect(existsSync(marker)).toBe(true);
      child.kill("SIGKILL");
      // Time for the system to queue the exit; on Windows Node then tells it before the messages.
      Atomics.wait(pause, 0, 0, 200);
      await exit;
      expect(heard).toEqual([...Array.from({ length: WORDS }, () => "word"), "exit"]);
    } finally {
      dir.remove();
    }
  });

  it("reports a failing entry module as a non-zero exit", async () => {
    const child = spawn("does-not-exist.mjs");
    expect((await exited(child)).code).not.toBe(0);
  });
});

describe("Node permission model (probe, ADR-0003)", () => {
  let sandbox: TempDir | undefined;

  afterEach(() => {
    sandbox?.remove();
  });

  it("confines file access, processes, workers and network to what is granted", async () => {
    sandbox = createTempDir("permission");
    const allowed = join(sandbox.path, "allowed");
    const forbidden = join(sandbox.path, "forbidden");
    mkdirSync(allowed);
    mkdirSync(forbidden);
    writeFileSync(join(allowed, "input.txt"), "in");
    writeFileSync(join(forbidden, "secret.txt"), "secret");

    const child = launcher.spawn({
      entry: join(sharedFixtures, "permission-probe.mjs"),
      args: [allowed, forbidden],
      permissions: {
        fsRead: [sharedFixtures, allowed],
        fsWrite: [allowed],
        allowNetwork: false,
        allowChildProcess: false,
        allowWorkers: false,
      },
    });
    started.push(child);
    const report = await new Promise<unknown>((resolve) => child.onMessage(resolve));
    expect(report).toEqual({
      readAllowed: "allowed",
      readForbidden: "denied",
      writeAllowed: "allowed",
      writeForbidden: "denied",
      network: "denied",
      childProcess: "denied",
      worker: "denied",
      permissionApi: "false",
    });
  });

  it("translates permissions into Node flags", () => {
    expect(
      permissionArgs({
        fsRead: ["/a"],
        fsWrite: ["/b"],
        allowNetwork: true,
        allowChildProcess: false,
        allowWorkers: false,
      }),
    ).toEqual([
      "--permission",
      "--no-experimental-sqlite",
      "--freeze-flags-after-init",
      "--allow-fs-read=/a",
      "--allow-fs-write=/b",
      "--allow-net",
    ]);
    expect(permissionArgs(undefined)).toEqual([]);
  });
});
