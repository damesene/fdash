import { formatPathText, MAX_FILE_HINTS, type PluginDto, type VfsPathDto } from "@fdash-app/contracts";
import type { CoreClient } from "../ports/core-client.ts";

/** A file as far as its content probe is concerned: where it is and which revision. */
export interface ProbedFile {
  readonly path: VfsPathDto;
  readonly size?: number | undefined;
  readonly mtimeMs?: number | undefined;
}

/**
 * How far the probe looks (ADR-0034): `list`, for rows whose extension is missing or ambiguous,
 * only the types that declare the extension (all types without one); `open`, when a file is opened
 * or shown in Info, also the other types' magic rules, so a wrong extension is found.
 */
export type ProbeLook = "list" | "open";

/** Answers kept; the oldest go first. */
const MAX_KNOWN = 20_000;

/** The probe as the store asks it: the content type per file in order, `null` for none. */
export type ProbeCall = (
  files: readonly ProbedFile[],
  look: ProbeLook,
) => Promise<readonly (string | null)[] | undefined>;

/** The probe over the core's `POST /fs/hints`: an unreadable item is `null` (the name decides). */
export function coreProbe(client: Pick<CoreClient, "fileHints">): ProbeCall {
  return async (files, look) => {
    const answer = await client.fileHints({
      body: {
        items: files.map((file) => ({
          path: file.path,
          probe: true,
          ...(look === "open" ? { anyType: true } : {}),
        })),
        // No rendition is asked; the size only matters for renditions.
        edge: 1,
      },
    });
    if (!answer.ok) return undefined;
    return answer.value.items.map((hint) => (hint.error === undefined ? (hint.contentType ?? null) : null));
  };
}

/**
 * The content types the core's probe found (ADR-0034), shared by the list's rows, opening a file
 * and Info: cached per file revision (path, size, modification time), plugin set
 * (`setPlugins`) and look, each asked once while it runs. A failed request counts as no match, so
 * the name decides and nothing waits forever.
 */
export class ContentTypes {
  readonly #probe: ProbeCall;
  readonly #known = new Map<string, string | null>();
  readonly #asking = new Map<string, Promise<string | null>>();
  readonly #listeners = new Set<() => void>();
  #plugins = "";
  #version = 0;

  constructor(probe: ProbeCall) {
    this.#probe = probe;
  }

  /** The enabled plugins decide the rules: answers for another set are not used. */
  setPlugins(plugins: readonly PluginDto[]): void {
    const fingerprint = plugins
      .filter((plugin) => plugin.status === "enabled")
      .map((plugin) => `${plugin.id}@${plugin.version}`)
      .sort()
      .join(",");
    if (fingerprint === this.#plugins) return;
    this.#plugins = fingerprint;
    this.#known.clear();
    this.#changed();
  }

  /** The answer for a file: a type id, `null` for none, `undefined` while unknown or asked. */
  known(file: ProbedFile, look: ProbeLook): string | null | undefined {
    return this.#known.get(this.#key(file, look));
  }

  /** The answer for a file, the best look first: what opening it found, else the list's. */
  best(file: ProbedFile): string | null | undefined {
    return this.known(file, "open") ?? this.known(file, "list");
  }

  /** Asks for the files not known or asked yet, in batches; listeners hear of the answers. */
  async request(files: readonly ProbedFile[], look: ProbeLook): Promise<void> {
    const keys = new Set<string>();
    const fresh = files.filter((file) => {
      const key = this.#key(file, look);
      if (this.#known.has(key) || this.#asking.has(key) || keys.has(key)) return false;
      keys.add(key);
      return true;
    });
    const batches: Promise<unknown>[] = [];
    for (let start = 0; start < fresh.length; start += MAX_FILE_HINTS) {
      batches.push(this.#ask(fresh.slice(start, start + MAX_FILE_HINTS), look));
    }
    await Promise.all(batches);
  }

  /** One file's content type, asked when not known yet. */
  async probe(file: ProbedFile, look: ProbeLook): Promise<string | null> {
    const key = this.#key(file, look);
    const known = this.#known.get(key);
    if (known !== undefined) return known;
    const asking = this.#asking.get(key);
    if (asking !== undefined) return asking;
    // The answer, also when the plugins changed meanwhile and it is not kept.
    return (await this.#ask([file], look))?.[0] ?? null;
  }

  /** Calls the listener after each change of what is known. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Changes with every answer (for `useSyncExternalStore`). */
  version(): number {
    return this.#version;
  }

  #ask(files: readonly ProbedFile[], look: ProbeLook): Promise<readonly (string | null)[] | undefined> {
    const plugins = this.#plugins;
    const keys = files.map((file) => this.#key(file, look));
    const answer = this.#probe(files, look).catch(() => undefined);
    keys.forEach((key, index) => {
      this.#asking.set(
        key,
        answer.then((types) => types?.[index] ?? null),
      );
    });
    return answer.then((types) => {
      for (const key of keys) this.#asking.delete(key);
      // Answers for a plugin set that changed meanwhile are not kept.
      if (plugins !== this.#plugins) return types;
      keys.forEach((key, index) => {
        this.#known.set(key, types?.[index] ?? null);
      });
      while (this.#known.size > MAX_KNOWN) {
        const oldest = this.#known.keys().next();
        if (oldest.done === true) break;
        this.#known.delete(oldest.value);
      }
      this.#changed();
      return types;
    });
  }

  #key(file: ProbedFile, look: ProbeLook): string {
    return [look, formatPathText(file.path), file.size ?? "", file.mtimeMs ?? ""].join("\u0000");
  }

  #changed(): void {
    this.#version += 1;
    for (const listener of this.#listeners) listener();
  }
}
