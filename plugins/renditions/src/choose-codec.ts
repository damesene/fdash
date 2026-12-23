import type { CallContext } from "@fdash-app/plugin-sdk/server";
import type { ImageCodec } from "./codec.ts";

export interface CodecLoaders {
  /** libvips; needs worker threads (capability `wasm.threads`). */
  readonly vips: () => Promise<ImageCodec>;
  /** The Squoosh codecs; work in any plugin process. */
  readonly squoosh: () => Promise<ImageCodec>;
}

/**
 * Picks the codec once per process (ADR-0034): `wasm-vips` when fdash granted this process worker
 * threads, otherwise, or when it fails to load, the Squoosh codecs. Never asks for threads itself.
 */
export function codecChooser(loaders: CodecLoaders): (ctx: CallContext) => Promise<ImageCodec> {
  let chosen: Promise<ImageCodec> | undefined;
  return (ctx) => {
    chosen ??= (async () => {
      if (ctx.offered("wasm.threads")) {
        try {
          return await loaders.vips();
        } catch (error) {
          ctx.log.write("warn", "wasm-vips did not load; using the Squoosh codecs", {
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      }
      return loaders.squoosh();
    })();
    // A failed load is tried again on the next render instead of failing every render after it.
    chosen.catch(() => {
      chosen = undefined;
    });
    return chosen;
  };
}
