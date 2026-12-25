import { readFile } from "node:fs/promises";
import { componentFile } from "../plugins.mjs";

/**
 * The parts of a plugin in Rust, which its component does not export (`tooling/rust-plugins/parts`): functions of a
 * plain WebAssembly module that take and answer JSON, bytes as `{ $bytes: "<base64>" }`. They run in Node, because the
 * tests want them at once, without a process between.
 */

/** What a function of the module asks the test for, and waits. What it throws is kept by the test. */
type Asks = Readonly<Record<string, (...args: never[]) => Promise<unknown>>>;

interface Memory {
  readonly buffer: ArrayBuffer;
}
interface Exports {
  readonly memory: Memory;
  fdash_parts_allocate(length: number): number;
  fdash_parts_free(at: number, length: number): void;
  fdash_parts_call(request: number, length: number): number;
}
/** The part of `WebAssembly` used here; its types come with the DOM library. */
interface WebAssemblyApi {
  instantiate(bytes: Uint8Array, imports: object): Promise<{ instance: { exports: object } }>;
  readonly Suspending: new (run: (...args: number[]) => Promise<number>) => object;
  promising(run: (...args: number[]) => number): (...args: number[]) => Promise<number>;
}
const webAssembly = (globalThis as unknown as { WebAssembly: WebAssemblyApi }).WebAssembly;

/** A failure a function of the module answers. */
export class PartsError extends Error {
  readonly failure: unknown;
  constructor(failure: unknown) {
    super(`The module answers ${JSON.stringify(failure)}`);
    this.failure = failure;
  }
}

const text = (value: unknown) =>
  JSON.stringify(value, function (this: Record<string, unknown>, key, part: unknown) {
    // Not `part`: a `Buffer` has made itself something else by now.
    const own = this[key];
    return own instanceof Uint8Array ? { $bytes: Buffer.from(own).toString("base64") } : part;
  });
/** Nothing is `undefined` here, as in the modules in JavaScript. */
const value = (json: string): unknown =>
  JSON.parse(json, (_key, part: unknown) => {
    if (part === null) return undefined;
    const bytes = (part as { $bytes?: unknown }).$bytes;
    return typeof bytes === "string" ? new Uint8Array(Buffer.from(bytes, "base64")) : part;
  });

export async function partsModule(id: string, asks: Asks) {
  const at = (from: number, length: number) => Buffer.from(parts.memory.buffer, from, length);
  const put = (bytes: Uint8Array) => {
    const into = parts.fdash_parts_allocate(bytes.length);
    at(into, bytes.length).set(bytes);
    return into;
  };
  const ask = async (from: number, length: number) => {
    const [name, args] = value(at(from, length).toString()) as [string, never[]];
    const answer = await Promise.resolve(asks[name]?.(...args)).then(
      (ok) => ({ ok }),
      (error: unknown) => ({ err: String(error) }),
    );
    const bytes = Buffer.from(text(answer));
    const framed = Buffer.alloc(4 + bytes.length);
    framed.writeUInt32LE(bytes.length);
    framed.set(bytes, 4);
    return put(framed);
  };
  const panicked = (from: number, length: number) => {
    throw new Error(at(from, length).toString());
  };
  const imports = { "fdash-parts": { ask: new webAssembly.Suspending(ask), panicked } };
  const { instance } = await webAssembly.instantiate(await readFile(componentFile(id)), imports);
  const parts = instance.exports as Exports;
  const callWaiting = webAssembly.promising(parts.fdash_parts_call);

  const request = (name: string, args: readonly unknown[]): [number, number] => {
    const bytes = Buffer.from(text([name, args]));
    return [put(bytes), bytes.length];
  };
  const answered = (from: number): unknown => {
    const length = 4 + at(from, 4).readUInt32LE();
    const json = at(from + 4, length - 4).toString();
    parts.fdash_parts_free(from, length);
    const answer = value(json) as { ok?: unknown; err?: unknown };
    if (answer.err !== undefined) throw new PartsError(answer.err);
    return answer.ok;
  };
  /** One call that waits at a time: they share a stack. */
  let last: Promise<unknown> = Promise.resolve();
  return {
    /** Calls a function that asks the test for nothing. */
    call: (name: string, ...args: unknown[]) => answered(parts.fdash_parts_call(...request(name, args))),
    /** Calls one that does. */
    wait(name: string, ...args: unknown[]): Promise<unknown> {
      const done = last.then(async () => answered(await callWaiting(...request(name, args))));
      last = done.catch(() => undefined);
      return done;
    },
  };
}
