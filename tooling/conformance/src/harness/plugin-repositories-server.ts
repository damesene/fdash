import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { listenLocally } from "./listen-locally.ts";

type Answer = (request: IncomingMessage, response: ServerResponse) => void;

/** A plugin repository on this machine whose files a case sets, and which counts what it is asked. */
export class PluginRepository {
  readonly #server: Server;
  readonly #answers = new Map<string, Answer>();
  /** The paths it was asked for, in order. */
  readonly asked: string[] = [];
  #origin = "";

  constructor() {
    this.#server = createServer((request, response) => {
      const path = request.url ?? "";
      this.asked.push(path);
      const answer = this.#answers.get(path);
      if (answer !== undefined) answer(request, response);
      else response.writeHead(404).end("404: Not Found");
    });
  }

  async start(): Promise<void> {
    this.#origin = `http://127.0.0.1:${await listenLocally(this.#server)}`;
  }

  /** Nobody is there any more. */
  async stop(): Promise<void> {
    const closed = new Promise((resolve) => this.#server.close(resolve));
    this.#server.closeAllConnections();
    await closed;
  }

  /** The full link of a file. */
  link(path: string): string {
    return `${this.#origin}${path}`;
  }

  answer(path: string, answer: Answer): void {
    this.#answers.set(path, answer);
  }

  /** Serves a file with an `ETag` of its content. */
  serve(path: string, content: string | Buffer): void {
    const etag = `"${sha256(content)}"`;
    this.answer(path, (request, response) => {
      if (request.headers["if-none-match"] === etag) response.writeHead(304, { etag }).end();
      else response.writeHead(200, { etag, "content-length": Buffer.byteLength(content) }).end(content);
    });
  }

  remove(path: string): void {
    this.#answers.delete(path);
  }

  /** Serves a package and answers its entry in the list of versions, with other fields where a case wants them. */
  publish(version: string, bytes: Buffer, other: Readonly<Record<string, unknown>> = {}): object {
    const path = `/${sha256(bytes)}.fdplug`;
    this.serve(path, bytes);
    const file = { url: this.link(path), size: bytes.length, sha256: sha256(bytes) };
    return { version, api: "^0.6.0", package: file, ...other };
  }
}

export const INDEX = "/fdash-plugins.json";

export interface IndexedPlugin {
  readonly id: string;
  readonly versions: readonly object[];
}

export function indexOf(...plugins: readonly IndexedPlugin[]): string {
  const named = plugins.map(({ id, versions }) => ({ id, name: `Plugin ${id}`, versions }));
  return JSON.stringify({ formatVersion: 1, name: "Test plugins", plugins: named });
}

function sha256(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}
