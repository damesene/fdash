import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { createServer } from "node:http";
import { type AddressInfo, createServer as createPlainServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** What the plugin `intruder` reaches for (`plugins/intruder/probes.js`). */
export interface Targets {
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
  /** The process each way to signal another one aims at. */
  readonly victims: Readonly<Record<string, number>>;
}

/** The ways of `probes.js` to signal another process. */
export const SIGNALS = ["kill", "internalKill", "namedKill", "requiredKill", "builtinKill", "debugProcess"];

/** Starts a process for each way to signal one, and tells which of them were hit: ended, or told to debug. */
export async function startVictims() {
  const hit = new Set<string>();
  const children = await Promise.all(
    SIGNALS.map(async (way) => {
      const program = "process.stdout.write('ready'); setInterval(() => undefined, 60_000);";
      const child = spawn(process.execPath, ["--inspect-port=0", "-e", program], { windowsHide: true });
      child.once("exit", () => hit.add(way));
      // Node says here that its debugger listens.
      child.stderr.once("data", () => hit.add(way));
      await once(child.stdout, "data");
      return child;
    }),
  );
  return {
    pids: Object.fromEntries(SIGNALS.map((way, index) => [way, children[index]?.pid ?? 0])),
    hit: () => SIGNALS.filter((way) => hit.has(way)),
    end: () => {
      for (const child of children) child.kill("SIGKILL");
    },
  };
}

/** Listens in every way the probes knock, and counts who comes. */
export async function listen(folder: string) {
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
