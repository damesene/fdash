import { definePlugin } from "@fdash-app/plugin-sdk/server";
import { codecChooser } from "./choose-codec.ts";
import { renderImage } from "./render-image.ts";
import { loadSquooshCodec } from "./squoosh-codec.ts";
import { loadVipsCodec } from "./vips-codec.ts";

/** `wasm-vips` next to the bundle (`dist/vendor`), copied there by the build; its threads load it too. */
const VIPS_MODULE = "./vendor/wasm-vips/vips-node.mjs";

/**
 * Built-in renditions plugin (ADR-0034): thumbnails and previews of JPEG, PNG and WebP images,
 * with ThumbHash placeholders.
 */
export default definePlugin({
  requires: ["renditions"],
  uses: ["wasm.threads", "log"],
  renditions: {
    image: renderImage(codecChooser({ vips: () => loadVipsCodec(VIPS_MODULE), squoosh: loadSquooshCodec })),
  },
});
