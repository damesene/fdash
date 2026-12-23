import { z } from "zod";

/**
 * Outside Node (the web app, plugin pages, the service worker) schemas validate without
 * generating code. Their Content-Security-Policy has no `'unsafe-eval'` (brief 12), and zod
 * otherwise probes for `new Function` when an object schema is made, which the browser reports as
 * a policy violation even though zod catches it. Node (server, workers, plugin hosts) keeps code
 * generation, which is faster. zod decides per schema when it is made, so this module runs before
 * any other module of this package (`index.ts` imports it first; `sideEffects` in package.json
 * keeps it in bundles).
 */
const inNode =
  typeof (globalThis as { readonly process?: { readonly versions?: { readonly node?: unknown } } }).process
    ?.versions?.node === "string";

if (!inNode) z.config({ jitless: true });
