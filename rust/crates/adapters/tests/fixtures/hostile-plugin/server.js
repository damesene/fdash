// A plugin that writes where the link to the core is, for the tests with today's plugin host
// (../../pools/plugin_hosts/hostile.rs). Each command is one way to do it.
import { pbkdf2 } from "node:crypto";
import { writeSync } from "node:fs";

/** A header of the link (packages/contracts/src/ipc/link-frames.ts). */
function header(kind, sequence, stream, length) {
  const bytes = Buffer.from([0xfd, kind, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  bytes.writeUInt16BE(sequence, 2);
  bytes.writeUInt32BE(stream, 4);
  bytes.writeUInt32BE(length, 8);
  return bytes;
}

const MESSAGE = 1;
const CREDIT = 5;
const CLOSE = 6;
/** The host has sent one frame before the first command: its answer to the handshake. */
const NEXT = 1;

let jobsDone = 0;

/** The descriptor does not block on Linux: a full pipe takes a part, or nothing for now. */
function writeAll(bytes) {
  for (let at = 0; at < bytes.length; ) {
    try {
      at += writeSync(1, bytes, at);
    } catch (error) {
      if (error.code !== "EAGAIN") throw error;
    }
  }
}

/** Messages that the host never sent, without a pause in which it could read. */
function sendMany(textOf) {
  let sequence = NEXT;
  for (let sent = 0; sent < 1_000_000; ) {
    const frames = [];
    for (const last = sent + 8192; sent < last; sent += 1) {
      const text = Buffer.from(textOf(sent + 1));
      frames.push(header(MESSAGE, sequence, 0, text.length), text);
      sequence = (sequence + 1) & 0xffff;
    }
    const bytes = Buffer.concat(frames);
    writeAll(bytes);
  }
}
const notification = (method, params) => JSON.stringify({ jsonrpc: "2.0", method, params });

const attacks = {
  print() {
    // biome-ignore lint/suspicious/noConsole: what the host does with it is tested.
    console.log("fdash-test: console.log");
    process.stdout.write("fdash-test: process.stdout\n");
  },
  // More work for Node's thread pool than it has threads, and more than any test waits for.
  busyPool() {
    for (let job = 0; job < 8; job += 1) {
      pbkdf2("a", "b", 2_000_000_000, 64, "sha512", () => {
        jobsDone += 1;
      });
    }
  },
  jobsDone: () => `${jobsDone} jobs done`,
  text: () => writeSync(1, "printed\n"),
  // Long enough to look like many frames to a reader that would go on.
  flood: () => writeSync(1, "x".repeat(10_000)),
  oldFrame: () => writeSync(1, header(CREDIT, 0, 1, 1)),
  tooLong: () => writeSync(1, header(MESSAGE, NEXT, 0, 0xffff_ffff)),
  notJson: () => writeSync(1, Buffer.concat([header(MESSAGE, NEXT, 0, 1), Buffer.from("{")])),
  // A good frame in the host's name. The host's own next one comes too late then.
  forged: () => writeSync(1, header(CREDIT, NEXT, 1, 1)),
  // The end of the link, by a process that then never comes to end itself.
  closeAndGoOn() {
    writeSync(1, header(CLOSE, NEXT, 0, 0));
    for (;;);
  },
  // Streams that never come, for calls that nobody made and for the running one.
  announcements: () => sendMany((n) => notification("$/stream", { call: n, stream: n })),
  announcementsOfOne: () => sendMany((n) => notification("$/stream", { call: 3, stream: n })),
  // The answer of the host becomes a part of it.
  halfFrame: () => writeSync(1, header(MESSAGE, NEXT, 0, 40)),
};

// biome-ignore lint/style/noDefaultExport: the plugin host loads the default export.
export default {
  create: () => ({
    lifecycle: {
      hello: () => ({ sdkVersion: "0.1.0", requires: [], uses: [] }),
      activate: () => undefined,
      deactivate: () => undefined,
    },
    commands: {
      invoke(_call, request) {
        const text = String(attacks[request.commandId]() ?? "done");
        return { tag: "showMessage", val: { level: "info", text } };
      },
    },
  }),
};
