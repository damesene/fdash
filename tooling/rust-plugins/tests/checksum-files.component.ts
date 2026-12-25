import { createHash } from "node:crypto";
import type { PluginModule, pluginRuntime } from "@fdash-app/contracts";
import { createPluginHarness } from "@fdash-app/plugin-sdk/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { CallSignal } from "../../../apps/plugin-host/src/runtime-peer.ts";
import { caller } from "../../../plugins/archive-zip/src/test-support/fake-host.ts";
import manifest from "../../../plugins/checksum/manifest.json" with { type: "json" };
import { pathJson } from "../../../plugins/checksum/src/paths.ts";
import javascript from "../../../plugins/checksum/src/server.ts";
import { boundedStreams, fail } from "./bounded-streams.ts";
import { componentPlugin } from "./component-plugin.ts";
import { endProcesses } from "./server-process.ts";

type VfsPath = pluginRuntime.VfsPath;

/** Both checksum plugins on the same files: every length around a block, broken files and input, several calls at once. */
const MIB = 1 << 20;
const MEMORY_MIB = 4;
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const path = (name: string): VfsPath => ({
  rootId: "test",
  mounts: [],
  segments: [{ tag: "text", val: name }],
});
const error = (code: string, message: string) => Object.assign(new Error(message), { code });
const PIECE = new Uint8Array(MIB).map((_, at) => (at * at) % 251);

/** What `files` answers: the size `stat` says, the pieces of the content, and a failure after them. */
interface File {
  readonly size: number;
  readonly pieces: () => Iterable<Uint8Array>;
  readonly fails?: boolean;
  /** The first piece comes, the others when this is done. */
  readonly until?: Promise<unknown>;
}

function start(plugin: PluginModule, files: Readonly<Record<string, File>>) {
  const bytes = boundedStreams();
  let running = new CallSignal();
  const progress: unknown[] = [];
  const fileOf = (target: VfsPath) =>
    files[target.segments[0]?.val ?? ""] ?? fail(`unknown file ${JSON.stringify(target)}`);
  const host = {
    bytes,
    files: {
      stat: async (_call: number, target: VfsPath) => {
        if (target.segments[0]?.val === "gone") throw error("notFound", "No such file");
        return { name: target.segments[0], kind: "file", size: fileOf(target).size };
      },
      read: async (_call: number, target: VfsPath) => {
        const file = fileOf(target);
        const signal = running;
        const stream = await bytes.open();
        void (async () => {
          let first = true;
          for (const piece of file.pieces()) {
            // As the core does it: the files of a cancelled job break off.
            if (signal.aborted) return bytes.abort(stream);
            await bytes.write(stream, piece);
            if (first) await file.until;
            first = false;
          }
          if (file.fails === true) bytes.abort(stream);
          else await bytes.finish(stream);
        })();
        return stream;
      },
    },
    job: { progress: (_call: number, update: unknown) => progress.push(update) },
    log: { write: () => undefined },
  } as unknown as Parameters<PluginModule["create"]>[0];
  const { tasks = fail("the plugin has no tasks") } = plugin.create(host, { signal: () => running });
  const hash = async (id: number, input: unknown) => {
    const result = await tasks.run({ id, caller }, { taskId: "hash", input: input as never });
    return result.report?.rows;
  };
  return {
    progress,
    /** Cancels what runs. */
    cancel: () => {
      running.abort();
      running = new CallSignal();
    },
    hash: (id: number, ...names: string[]) => hash(id, { paths: names.map(path) }),
    run: hash,
  };
}

const outcome = async (run: Promise<unknown>) =>
  run.then(
    (value) => ({ value }),
    (failure: { code?: string }) => ({ code: failure.code }),
  );

afterAll(endProcesses);

describe.each([
  ["JavaScript", javascript],
  ["Rust", componentPlugin("checksum")],
] as const)("the checksum plugin in %s", { timeout: 60_000 }, (_name, plugin: PluginModule) => {
  it("hashes files of every length around a block, however they are split", async () => {
    const files = Object.fromEntries(
      [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 129, 1000].map((length) => [
        `${length}.bin`,
        Uint8Array.from({ length }, (_, at) => (at * 31) % 256),
      ]),
    );
    const names = Object.keys(files);
    const expected = names.map((name) => sha256(files[name] ?? fail(name)));
    for (const chunkSize of [1, 55, 56, 63, 64, 65, 333]) {
      const h = createPluginHarness(plugin, { manifest, files, chunkSize });
      const { report } = await h.task("hash", { paths: names.map((name) => pathJson(h.path(name))) });
      expect(report?.rows).toMatchObject(expected.map((digest) => ({ sha256: digest })));
    }
  });

  it("hashes a million letters as the standard says", async () => {
    const files = { "a.txt": "a".repeat(1_000_000) };
    const h = createPluginHarness(plugin, { manifest, files });
    const { report } = await h.task("hash", { paths: [pathJson(h.path("a.txt"))] });
    const digest = "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0";
    expect(report?.rows).toEqual([{ name: "a.txt", size: 1_000_000, sha256: digest }]);
  });

  describe("with files that change or fail", () => {
    const text = PIECE.subarray(0, 100_000);
    const whole = { size: text.length, pieces: () => [text] };
    let plugged: ReturnType<typeof start>;
    beforeEach(() => {
      plugged = start(plugin, {
        "whole.bin": whole,
        "shorter.bin": { ...whole, size: 200_000 },
        "longer.bin": { ...whole, size: 10 },
        "broken.bin": { ...whole, size: 200_000, fails: true },
      });
    });

    it("reports what was read, not what the folder said", async () => {
      const row = (name: string) => ({ name, size: text.length, sha256: sha256(text) });
      expect(await plugged.hash(1, "shorter.bin", "longer.bin")).toEqual([
        row("shorter.bin"),
        row("longer.bin"),
      ]);
      expect(plugged.progress.at(-1)).toMatchObject({ bytesDone: 200_000, bytesTotal: 200_010 });
    });

    it("gives no report when a file is gone or breaks off, and hashes the next one", async () => {
      expect(await outcome(plugged.hash(1, "whole.bin", "gone"))).toEqual({ code: "notFound" });
      expect(await outcome(plugged.hash(2, "whole.bin", "broken.bin"))).toHaveProperty("code");
      expect(await plugged.hash(3, "whole.bin")).toMatchObject([{ sha256: sha256(text) }]);
    });

    it("refuses input that names no files", async () => {
      for (const input of [null, [], "x", 1, {}, { paths: null }, { paths: [] }, { paths: "a" }])
        expect(await outcome(plugged.run(1, input)), JSON.stringify(input)).toEqual({ code: "invalidInput" });
    });
  });

  it("ends the hash of a large file when it is cancelled, and hashes the next one", async () => {
    let begun: () => void = () => undefined;
    const reading = new Promise<void>((resolve) => {
      begun = resolve;
    });
    // It has no end, so only the plugin itself can end the hash.
    function* pieces() {
      for (let count = 0; ; count++) {
        if (count === 8) begun();
        yield PIECE;
      }
    }
    const { cancel, hash } = start(plugin, {
      "endless.bin": { size: Number.MAX_SAFE_INTEGER, pieces },
      "small.bin": { size: MIB, pieces: () => [PIECE] },
    });
    const cancelled = outcome(hash(1, "endless.bin", "small.bin"));
    await reading;
    cancel();
    expect(await cancelled).toHaveProperty("code");
    expect(await hash(2, "small.bin")).toMatchObject([{ sha256: sha256(PIECE) }]);
  });

  it("refuses commands and tasks it does not have", async () => {
    const { commands, tasks } = plugin.create({} as never, { signal: () => new CallSignal() });
    const call = { id: 1, caller };
    const request = { selection: [], cwd: path(""), layout: "dual", pointer: "fine" } as const;
    await expect(
      (async () => commands?.invoke(call, { ...request, commandId: "checksum.md5" } as never))(),
    ).rejects.toMatchObject({ code: "unsupported", message: "Unknown command 'checksum.md5'" });
    await expect((async () => tasks?.run(call, { taskId: "toString", input: null }))()).rejects.toMatchObject(
      { code: "unsupported", message: "Unknown task 'toString'" },
    );
  });

  it("hashes one selection while the file of another waits", async () => {
    let go: () => void = () => undefined;
    const until = new Promise<void>((resolve) => {
      go = resolve;
    });
    const pieces = () => [PIECE, PIECE, PIECE];
    const { hash } = start(plugin, {
      "slow.bin": { size: 3 * MIB, pieces, until },
      "fast.bin": { size: 3 * MIB, pieces },
    });
    const digest = sha256(Buffer.concat([PIECE, PIECE, PIECE]));
    let ended = false;
    const slow = hash(1, "slow.bin").then((rows) => {
      ended = true;
      return rows;
    });
    const fast = await Promise.all([hash(2, "fast.bin"), hash(3, "fast.bin", "fast.bin")]);
    expect(fast.flat()).toEqual(
      Array.from({ length: 3 }, () => ({ name: "fast.bin", size: 3 * MIB, sha256: digest })),
    );
    expect(ended).toBe(false);
    go();
    expect(await slow).toEqual([{ name: "slow.bin", size: 3 * MIB, sha256: digest }]);
  });
});

describe("the checksum plugin in Rust", { timeout: 240_000 }, () => {
  it(`hashes two files of 300 MiB at once in ${MEMORY_MIB} MiB of memory`, async () => {
    const count = 300;
    const expected = createHash("sha256");
    for (let at = 0; at < count; at++) expected.update(PIECE);
    const digest = expected.digest("hex");
    const pieces = () => Array.from({ length: count }, () => PIECE);
    const { hash } = start(componentPlugin("checksum", MEMORY_MIB), {
      "large.bin": { size: count * MIB, pieces },
    });
    const both = await Promise.all([hash(1, "large.bin"), hash(2, "large.bin")]);
    for (const rows of both) expect(rows).toMatchObject([{ size: count * MIB, sha256: digest }]);
  });
});
