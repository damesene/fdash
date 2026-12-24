// A child that keeps every rule of the link's frames and tries to fill the memory of the core
// (../link/greedy_peer.rs). The first argument is the way, the second how often.
import { readSync, writeSync } from "node:fs";

const [, , attack, times] = process.argv;
const count = Number(times);
const [MESSAGE, DATA, END] = [1, 2, 3];
let sequence = 0;

/** A header of the link (packages/contracts/src/ipc/link-frames.ts). */
function header(kind, stream, length) {
  const bytes = Buffer.from([0xfd, kind, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  bytes.writeUInt16BE(sequence, 2);
  bytes.writeUInt32BE(stream, 4);
  bytes.writeUInt32BE(length, 8);
  sequence = (sequence + 1) & 0xffff;
  return bytes;
}

function write(parts) {
  const bytes = Buffer.concat(parts);
  for (let at = 0; at < bytes.length; ) at += writeSync(1, bytes, at);
}

const BATCH = 16_384;
const ONE = Buffer.from([1]);

const attacks = {
  /** Streams of single bytes, each within its credit. */
  tinyParts() {
    for (let stream = 1; stream <= count; stream += 1) {
      for (let sent = 0; sent < 2 << 20; sent += BATCH) {
        write(Array.from({ length: BATCH }, () => [header(DATA, stream, 1), ONE]).flat());
      }
    }
  },
  /** Every read of the core has one byte that stays; the reader of stream 2 has gone. */
  pinnedReads() {
    write([header(DATA, 2, 1), ONE]);
    // The core says a word once the reader has gone. Before that the stream has only its credit, and a
    // single byte brings no news of credit, so what comes is the word.
    readSync(0, Buffer.alloc(1));
    const large = Buffer.alloc(256 * 1024 - 64);
    for (let time = 0; time < count; time += 1) {
      write([header(DATA, 1, 1), ONE, header(DATA, 2, large.length), large]);
    }
  },
  /** Streams that end at once, without a byte. */
  emptyStreams() {
    for (let first = 1; first <= count; first += BATCH) {
      write(Array.from({ length: BATCH }, (_, index) => header(END, first + index, 0)));
    }
  },
  /** Messages whose values need far more memory than their bytes. */
  smallMessages() {
    const value = Buffer.from('{"a":0}');
    for (let sent = 0; sent < count; sent += BATCH) {
      write(Array.from({ length: BATCH }, () => [header(MESSAGE, 0, value.length), value]).flat());
    }
  },
  /** Exactly as many small messages, then a part of a stream and two more messages, and it is killed. */
  lastWords() {
    const value = Buffer.from('{"a":0}');
    const message = () => [header(MESSAGE, 0, value.length), value];
    for (let sent = 0; sent < count; sent += BATCH) {
      write(Array.from({ length: Math.min(BATCH, count - sent) }, message).flat());
    }
    write([header(DATA, 1, 1), ONE, ...message(), ...message()]);
    process.kill(process.pid, "SIGKILL");
  },
  /** One message of many short lists. */
  nestedMessage() {
    const text = Buffer.from(`[${"[0],".repeat(count)}0]`);
    // As many frames as the longest one asks for.
    write([header(MESSAGE, 0, text.length), text]);
  },
};

try {
  attacks[attack]();
  const done = Buffer.from('"done"');
  write([header(MESSAGE, 0, done.length), done]);
} catch {
  // The core has closed the link.
}
// It lives until the core ends it.
setInterval(() => undefined, 1_000);
