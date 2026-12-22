/**
 * The part of the global `WebAssembly` API the loader uses. Node has it, but its type declarations
 * come with the DOM library, which Node packages do not load (tooling/tsconfig/node.json).
 */

/** A compiled core module (`WebAssembly.Module`), opaque here. */
export interface CoreModule {
  readonly __coreModule: unique symbol;
}

interface WebAssemblyApi {
  compile(bytes: Uint8Array): Promise<CoreModule>;
  /** A trap: `unreachable` (a Rust panic), an out-of-bounds access, a stack overflow. */
  readonly RuntimeError: abstract new (
    ...args: never[]
  ) => Error;
}

export const webAssembly = (globalThis as unknown as { readonly WebAssembly: WebAssemblyApi }).WebAssembly;
