import { Socket } from "node:net";
import { Readable } from "node:stream";
import { isatty } from "node:tty";
import { connectToForkingParent } from "./fork/fork-parent-transport.ts";
import { FramedTransport } from "./framed-transport.ts";
import type { MessageTransport } from "./message-transport.ts";

const STDIN = 0;
const STDOUT = 1;

/**
 * The child's side of the link to the process that started it. Call it before any other code can write.
 * Returns `undefined` when somebody started the process by hand. A child of the Node core has that core's
 * link; without the Node core this function is {@link connectOverStdio} alone.
 */
export function connectToParent(): MessageTransport | undefined {
  return connectToForkingParent() ?? connectOverStdio();
}

/**
 * The link is this process's stdin and stdout, used as sockets of the event loop. That works under the Node
 * permission model without network access, and it takes none of the few threads of Node's pool: a plugin that
 * keeps them busy (compression, hashes, files) is still reached and heard at once. From here on what the
 * process prints (`console.log`, `process.stdout`) goes to its stderr, and its stdin is empty. Code that
 * writes to descriptor 1 itself still reaches the link; the parent refuses that and ends the process.
 */
function connectOverStdio(): MessageTransport | undefined {
  if (isatty(STDIN) || isatty(STDOUT)) return undefined;
  const input = socketOn(STDIN);
  const output = socketOn(STDOUT);
  if (input === undefined || output === undefined) return undefined;
  const noInput = Readable.from([]);
  Object.defineProperty(process, "stdin", { get: () => noInput });
  Object.defineProperty(process, "stdout", { get: () => process.stderr });
  return new FramedTransport(input, output, (problem) =>
    process.stderr.write(`fdash: the link to the parent process is broken: ${problem}\n`),
  );
}

/** `undefined` for a descriptor that is no pipe: a file or the null device. */
function socketOn(fd: typeof STDIN | typeof STDOUT): Socket | undefined {
  try {
    return new Socket({ fd, readable: fd === STDIN, writable: fd === STDOUT });
  } catch {
    return undefined;
  }
}
