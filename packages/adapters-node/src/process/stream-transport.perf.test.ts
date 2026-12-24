import { fork } from "node:child_process";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import type { IncomingBinaryStream, ManagedProcess } from "@fdash-app/application";
import { afterEach, describe, expect, it } from "vitest";
import { ForkProcessLauncher } from "./fork-process-launcher.ts";

/**
 * Real processes: JSON messages and raw binary streams between a parent and a forked child
 * (ADR-0014).
 *
 * The throughput tests prove file content is not encoded on the way: 1 GiB crosses the process
 * boundary in each direction and may take at most {@link MAX_SLOWDOWN} times as long as the same
 * bytes over a bare pipe measured on the same machine in the same run, so the check holds on slow
 * CI runners too. Measured on the 3-core dev machine (2026-12-23, docs/progress/m6-performance.md):
 * bare pipe 0.46 to 0.57 s per GiB, transport 0.49 to 0.54 s child to parent (at most 1.11 times
 * the bare pipe) and 0.41 to 0.43 s parent to child (faster than the bare pipe's file stream:
 * `PipeReadStream` reads ahead); JSON with base64 about ten times the bare pipe, which fails.
 *
 * The whole file runs in the serial perf run (vitest.perf.config.ts, docs/testing.md): its limits
 * are timings, and its functional tests share the same process helpers.
 */

const fixture = fileURLToPath(
  new URL("../../../../rust/crates/adapters/tests/fixtures/binary-peer.mjs", import.meta.url),
);
const rawFixture = fileURLToPath(new URL("../../test-fixtures/raw-pipe.mjs", import.meta.url));
const launcher = new ForkProcessLauncher();
const started: ManagedProcess[] = [];
const CHUNK = 1 << 20;
// Content pattern: 64 KiB segment n holds the byte n % 251. Every chunk sent is a view of one
// buffer made once (as the bare-pipe baseline sends one buffer), so the timing measures the
// transport and not the allocation of a fresh MiB per chunk. Same code in binary-peer.mjs.
const SEGMENT = 1 << 16;
const PER_CHUNK = CHUNK / SEGMENT;
const PATTERN = Buffer.alloc((251 + PER_CHUNK) * SEGMENT);
for (let segment = 0; segment < 251 + PER_CHUNK; segment += 1) {
  PATTERN.fill(segment % 251, segment * SEGMENT, (segment + 1) * SEGMENT);
}
const patternChunk = (index: number): Buffer => {
  const start = ((index * PER_CHUNK) % 251) * SEGMENT;
  return PATTERN.subarray(start, start + CHUNK);
};
const patternAt = (offset: number): number => Math.floor(offset / SEGMENT) % 251;
const GIB = 1 << 30;
/**
 * Allowed time relative to a bare pipe: file bytes move at close to native speed (owner,
 * 2026-12-23). Measured at most 1.11; never loosen it (docs/testing.md "Timing tests").
 */
const MAX_SLOWDOWN = 1.5;
/** Absolute ceiling, only so a broken machine fails instead of hanging. */
const MAX_SECONDS_PER_GIB = 30;

/** Seconds the same bytes need as base64 in JSON messages (what the transport must not do). */
async function base64JsonSeconds(bytes: number): Promise<number> {
  const child = fork(rawFixture, [], {
    serialization: "json",
    stdio: ["ignore", "inherit", "inherit", "ipc", "pipe", "pipe"],
  });
  try {
    await new Promise((resolve) => child.once("message", resolve));
    const startedAt = performance.now();
    let received = 0;
    await new Promise<void>((resolve) => {
      child.on("message", (raw: { type: string; base64?: string }) => {
        if (raw.type === "data" && raw.base64 !== undefined)
          received += Buffer.from(raw.base64, "base64").length;
        if (raw.type === "end") resolve();
      });
      child.send({ type: "sendBase64", bytes });
    });
    expect(received).toBe(bytes);
    return (performance.now() - startedAt) / 1000;
  } finally {
    child.kill("SIGKILL");
  }
}

/** Seconds a bare pipe needs for `bytes` in the given direction (no framing, no checks). */
async function bareSeconds(direction: "toParent" | "toChild", bytes: number): Promise<number> {
  const child = fork(rawFixture, [], {
    serialization: "json",
    stdio: ["ignore", "inherit", "inherit", "ipc", "pipe", "pipe"],
  });
  try {
    await new Promise((resolve) => child.once("message", resolve));
    const pipes: readonly unknown[] = child.stdio;
    const startedAt = performance.now();
    if (direction === "toParent") {
      child.send({ type: "send", bytes });
      let received = 0;
      for await (const chunk of pipes[5] as Readable) received += (chunk as Buffer).length;
      expect(received).toBe(bytes);
    } else {
      const done = new Promise((resolve) => child.once("message", resolve));
      child.send({ type: "receive" });
      const input = pipes[4] as Writable;
      const chunk = Buffer.alloc(CHUNK, 7);
      for (let sent = 0; sent < bytes; sent += CHUNK) {
        if (!input.write(chunk)) await new Promise((resolve) => input.once("drain", resolve));
      }
      input.end();
      await done;
    }
    return (performance.now() - startedAt) / 1000;
  } finally {
    child.kill("SIGKILL");
  }
}

interface Message {
  readonly type: string;
  readonly id?: number;
  readonly bytes?: number;
  readonly intact?: boolean;
  readonly message?: unknown;
}

function spawn(): ManagedProcess {
  const child = launcher.spawn({
    entry: fixture,
    permissions: {
      // The repository: the transport reads the framing from `@fdash-app/contracts` and its zod.
      fsRead: [join(fixture, "../../../../../..")],
      fsWrite: [],
      allowNetwork: false,
      allowChildProcess: false,
      allowWorkers: false,
    },
  });
  started.push(child);
  return child;
}

function next(child: ManagedProcess, type: string): Promise<Message> {
  return new Promise((resolve) => {
    child.onMessage((raw) => {
      const message = raw as Message;
      if (message.type === type) resolve(message);
    });
  });
}

function nextStream(child: ManagedProcess): Promise<IncomingBinaryStream> {
  return new Promise((resolve) => child.onStream(resolve));
}

async function consume(stream: IncomingBinaryStream): Promise<{ bytes: number; intact: boolean }> {
  let bytes = 0;
  let intact = true;
  for await (const chunk of stream) {
    // Pieces may split chunks anywhere: check the first and last byte against their offsets.
    if (chunk[0] !== patternAt(bytes) || chunk[chunk.length - 1] !== patternAt(bytes + chunk.length - 1)) {
      intact = false;
    }
    bytes += chunk.length;
  }
  return { bytes, intact };
}

/**
 * Holds the transport to {@link MAX_SLOWDOWN}. The fastest of interleaved runs estimates each path's
 * own cost: one sample of each is decided by whatever else the machine does at that moment.
 */
async function expectNearBarePipe(
  direction: "toParent" | "toChild",
  transportSeconds: () => Promise<number>,
): Promise<void> {
  const bareRuns: number[] = [];
  const transportRuns: number[] = [];
  for (let run = 0; run < 3; run += 1) {
    bareRuns.push(await bareSeconds(direction, GIB));
    transportRuns.push(await transportSeconds());
  }
  const bare = Math.min(...bareRuns);
  const seconds = Math.min(...transportRuns);
  expect(seconds).toBeLessThan(MAX_SECONDS_PER_GIB);
  expect(seconds, `transport ${seconds.toFixed(2)} s, bare pipe ${bare.toFixed(2)} s`).toBeLessThan(
    Math.max(MAX_SLOWDOWN * bare, 0.5),
  );
}

afterEach(() => {
  for (const child of started.splice(0)) child.kill("SIGKILL");
});

describe("StreamTransport over forked processes", () => {
  it("exchanges JSON messages and reports connect, disconnect and exit", async () => {
    const child = spawn();
    const connected = new Promise<void>((resolve) => child.onConnect(resolve));
    await next(child, "ready");
    await connected;
    const echo = next(child, "echo");
    expect(child.send({ type: "hello", nested: { list: [1, "two", null] } })).toBe(true);
    expect((await echo).message).toEqual({ type: "hello", nested: { list: [1, "two", null] } });
    const disconnected = new Promise<void>((resolve) => child.onDisconnect(resolve));
    const exit = new Promise<number | null>((resolve) => child.onExit((code) => resolve(code)));
    child.close();
    await disconnected;
    expect(await exit).toBe(0);
    expect(child.send({ type: "late" })).toBe(false);
  });

  it("delivers an aborted stream as an error to the receiver", async () => {
    const child = spawn();
    await next(child, "ready");
    const incoming = nextStream(child);
    child.send({ type: "send", bytes: 3 * CHUNK, abort: true });
    await expect(consume(await incoming)).rejects.toThrow(/aborted/);
  });

  it("fails open streams when the other process dies", async () => {
    const child = spawn();
    await next(child, "ready");
    const incoming = nextStream(child);
    child.send({ type: "send", bytes: 64 * GIB });
    const stream = await incoming;
    child.kill("SIGKILL");
    await expect(consume(stream)).rejects.toThrow();
  });

  it(`moves 1 GiB child to parent at most ${MAX_SLOWDOWN}x slower than a bare pipe`, async () => {
    await expectNearBarePipe("toParent", async () => {
      const child = spawn();
      await next(child, "ready");
      const incoming = nextStream(child);
      const startedAt = performance.now();
      child.send({ type: "send", bytes: GIB });
      const result = await consume(await incoming);
      const seconds = (performance.now() - startedAt) / 1000;
      expect(result).toEqual({ bytes: GIB, intact: true });
      return seconds;
    });
  }, 60_000);

  it(`moves 1 GiB parent to child at most ${MAX_SLOWDOWN}x slower than a bare pipe`, async () => {
    await expectNearBarePipe("toChild", async () => {
      const child = spawn();
      await next(child, "ready");
      const received = next(child, "received");
      const startedAt = performance.now();
      const stream = child.openStream();
      for (let index = 0; index * CHUNK < GIB; index += 1) {
        await stream.write(patternChunk(index));
      }
      await stream.end();
      const result = await received;
      const seconds = (performance.now() - startedAt) / 1000;
      expect(result).toMatchObject({ bytes: GIB, intact: true });
      return seconds;
    });
  }, 60_000);

  it("would catch encoding: base64 in JSON messages fails the same limit (negative control)", async () => {
    const bytes = 256 * CHUNK;
    // A single small sample is dominated by load from parallel test files (the review saw it fail
    // under `pnpm check`). The fastest of interleaved runs estimates each path's own cost.
    const bareRuns: number[] = [];
    const encodedRuns: number[] = [];
    for (let run = 0; run < 5; run += 1) {
      bareRuns.push(await bareSeconds("toParent", bytes));
      encodedRuns.push(await base64JsonSeconds(bytes));
    }
    const bare = Math.min(...bareRuns);
    const encoded = Math.min(...encodedRuns);
    expect(encoded, `base64 ${encoded.toFixed(2)} s, bare pipe ${bare.toFixed(2)} s`).toBeGreaterThan(
      MAX_SLOWDOWN * bare,
    );
  }, 60_000);
});
