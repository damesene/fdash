/**
 * The Node and web APIs the zip tests use to build fixtures and cross-check results independently of
 * the code under test. The plugin compiles against ES2024 only (no Node or DOM types), so they are
 * looked up at run time and typed here by their shape.
 */
export interface NodeZlib {
  deflateRawSync(data: Uint8Array): Uint8Array;
  inflateRawSync(data: Uint8Array): Uint8Array;
  crc32(data: Uint8Array, value?: number): number;
}

interface TextEncoderLike {
  encode(text: string): Uint8Array;
}

/** A specifier TypeScript does not resolve: the plugin has no Node types. */
const ZLIB: string = "node:zlib";

export const zlib = (await import(ZLIB)) as NodeZlib;

const encoder = new (Reflect.get(globalThis, "TextEncoder") as new () => TextEncoderLike)();

/** UTF-8 bytes through the runtime's `TextEncoder`. */
export function utf8(text: string): Uint8Array {
  return encoder.encode(text);
}
