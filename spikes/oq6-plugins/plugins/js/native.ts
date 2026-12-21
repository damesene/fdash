// JavaScript plugin build that hashes with node:crypto (native code, as a real plugin would).
import { createHash } from "node:crypto";
import { createPlugin } from "./core.ts";

export const plugin = createPlugin(() => {
  const h = createHash("sha256");
  return { update: (c) => h.update(c), digestHex: () => h.digest("hex") };
});
