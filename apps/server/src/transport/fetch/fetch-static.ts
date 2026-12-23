import { open, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { APP_HEADERS } from "../http/security-headers.ts";
import { staticCacheControl } from "../http/static-cache.ts";
import type { FetchResponses } from "./fetch-responses.ts";

/** Content types of the web app's files (Vite's output, icons, the manifest). */
const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
};

/**
 * The built web app's files over the fetch transport, with the app's headers and caching (as
 * `@fastify/static` serves them in the HTTP server): a page navigation to an unknown path gets
 * `index.html` (SPA fallback), a missing asset is a 404 so an old client notices (G40). Paths
 * never leave the folder.
 */
export class StaticFiles {
  readonly #dir: string;
  readonly #responses: FetchResponses;

  constructor(dir: string, responses: FetchResponses) {
    this.#dir = resolve(dir);
    this.#responses = responses;
  }

  /** The file for `pathname`, or `undefined` when there is none (the caller answers 404). */
  async serve(pathname: string, request: Request): Promise<Response | undefined> {
    let relative: string;
    try {
      relative = decodeURIComponent(pathname).replace(/^\/+/, "");
    } catch {
      return undefined;
    }
    const file = await this.#file(relative === "" ? "index.html" : relative);
    if (file !== undefined) return this.#send(file, request);
    const navigation = !pathname.startsWith("/assets/") && request.headers.get("sec-fetch-dest") !== "script";
    const accept = request.headers.get("accept") ?? "";
    if (request.method === "GET" && navigation && accept.includes("text/html")) {
      const index = await this.#file("index.html");
      return index === undefined ? undefined : this.#send(index, request);
    }
    return undefined;
  }

  async #file(relative: string): Promise<{ readonly path: string; readonly name: string } | undefined> {
    const path = resolve(this.#dir, relative);
    if (path !== this.#dir && !path.startsWith(this.#dir + sep)) return undefined;
    const info = await stat(path).catch(() => undefined);
    return info?.isFile() === true ? { path, name: relative.split(sep).join("/") } : undefined;
  }

  async #send(file: { readonly path: string; readonly name: string }, request: Request): Promise<Response> {
    const headers = {
      ...APP_HEADERS,
      "content-type": TYPES[extname(file.path).toLowerCase()] ?? "application/octet-stream",
      "cache-control": staticCacheControl(file.name),
    };
    if (request.method === "HEAD") return this.#responses.respond(200, headers);
    const handle = await open(file.path, "r");
    const body = Readable.toWeb(handle.createReadStream()) as ReadableStream<Uint8Array>;
    return this.#responses.respond(200, headers, body);
  }
}
