import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { PLUGIN_REPOSITORY } from "../fixtures/run-folders.ts";
import { zipBytes } from "../fixtures/zip-file.ts";

const INDEX = new URL(PLUGIN_REPOSITORY);

/** The made-up plugin the repository offers. */
export const CLOCK = {
  id: "e2e-clock",
  name: "E2E clock",
  description: "Tells the time to the specs.",
} as const;

/** What a version of the made-up plugin asks for, and what else its index entry says. */
export interface ClockVersion {
  readonly version: string;
  readonly network?: readonly string[];
  readonly entry?: Readonly<Record<string, unknown>>;
}

/** The plugin repository of the specs: a server on this machine at the address the server under test knows. */
export class RepositoryServer {
  readonly #files = new Map<string, Buffer>();
  readonly #server: Server;

  constructor() {
    this.#server = createServer((request, response) => {
      const file = this.#files.get(request.url ?? "");
      if (file === undefined) response.writeHead(404).end("404: Not Found");
      else response.writeHead(200, { "content-length": file.length }).end(file);
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.#server.once("error", reject);
      this.#server.listen(Number(INDEX.port), INDEX.hostname, resolve);
    });
  }

  async stop(): Promise<void> {
    const closed = new Promise((resolve) => this.#server.close(resolve));
    this.#server.closeAllConnections();
    await closed;
  }

  /** Offers these versions of the clock, the newest first; `withdrawn` maps a version to its reason. */
  publish(versions: readonly ClockVersion[], withdrawn: Readonly<Record<string, string>> = {}): void {
    const entries = [
      ...versions.map((version) => this.#entry(version)),
      ...Object.entries(withdrawn).map(([version, reason]) => ({ version, withdrawn: reason })),
    ];
    const index = { formatVersion: 1, name: "E2E plugins", plugins: [{ ...CLOCK, versions: entries }] };
    this.#files.set(INDEX.pathname, Buffer.from(JSON.stringify(index)));
  }

  /** The index is there and lists no plugin. */
  publishNothing(): void {
    const index = { formatVersion: 1, name: "E2E plugins", plugins: [] };
    this.#files.set(INDEX.pathname, Buffer.from(JSON.stringify(index)));
  }

  /** The index is gone; the server answers 404. */
  unpublish(): void {
    this.#files.delete(INDEX.pathname);
  }

  #entry({ version, network = [], entry = {} }: ClockVersion): object {
    const manifest = { ...CLOCK, version, api: "^0.6.0", permissions: { fs: "none", network } };
    const bytes = zipBytes({ "manifest.json": JSON.stringify(manifest) });
    const path = `/${CLOCK.id}-${version}.fdplug`;
    this.#files.set(path, bytes);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    return {
      version,
      api: "^0.6.0",
      package: { url: INDEX.origin + path, size: bytes.length, sha256 },
      ...entry,
    };
  }
}
