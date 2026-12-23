/**
 * The folder of the bindings generator that `@bytecodealliance/jco-transpile` vendors (not a
 * package export, hence resolved next to the package's entry). The runtime bundle of the plugin
 * host replaces this module (`tooling/docker/bundle-runtime.mjs`): there the generator's files lie
 * next to the bundle, in `vendor/jco-transpile/`, and no `node_modules` exists.
 */
export function jcoVendorFolder(): URL {
  return new URL("../vendor/", import.meta.resolve("@bytecodealliance/jco-transpile"));
}
