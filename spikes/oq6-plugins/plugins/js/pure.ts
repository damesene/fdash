// JavaScript plugin build that hashes in pure JavaScript (@noble/hashes), as a JS-in-Wasm build must.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { createPlugin } from "./core.ts";

export const plugin = createPlugin(() => {
  const h = sha256.create();
  return { update: (c) => h.update(c), digestHex: () => bytesToHex(h.digest()) };
});
