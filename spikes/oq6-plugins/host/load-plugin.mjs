// Loads one build of the spike plugin and adapts it to the host's calling convention.

const DIST = new URL("../dist/", import.meta.url);

const JS = { "js-native": "js-native/plugin.js", "js-pure": "js-pure/plugin.js" };
const COMPONENTS = {
  rust: "rust/js/plugin.js",
  "js-sm": "js-wasm/sm/plugin.js",
  "js-qjs": "js-wasm/qjs/plugin.js",
};

export const VARIANTS = ["transport", ...Object.keys(JS), ...Object.keys(COMPONENTS)];

export async function loadPlugin(variant) {
  if (variant === "transport") {
    // Baseline: no plugin work at all, so the numbers show the transport alone.
    return {
      ping: (n) => n + 1,
      hashBegin: () => 1,
      hashUpdate: () => {
        // The baseline does no work.
      },
      hashFinish: () => "",
      imageInfo: () => undefined,
      plan: () => [],
      planJson: () => "[]",
    };
  }
  if (JS[variant] !== undefined) return (await import(new URL(JS[variant], DIST).href)).plugin;
  const c = await import(new URL(COMPONENTS[variant], DIST).href);
  // Component bindings: WIT u64 is a bigint in JavaScript, so sizes are converted on the way in.
  return {
    ping: c.ping,
    hashBegin: c.hashBegin,
    hashUpdate: c.hashUpdate,
    hashFinish: c.hashFinish,
    imageInfo: c.imageInfo,
    planJson: c.planJson,
    plan: (entries) => c.plan(entries.map((e) => ({ name: e.name, size: BigInt(e.size), isDir: e.isDir }))),
  };
}
