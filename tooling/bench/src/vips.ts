/**
 * libvips (`wasm-vips`), which makes the pictures of the benchmark and of the tests of the renditions plugin, and
 * reads what the plugin made of them. A tool of this repository alone: nothing that ships contains it.
 * `Vips`: the part of it the caller uses; its own types need the DOM library.
 */
export async function loadVips<Vips>(): Promise<Vips> {
  const { default: load } = (await import("wasm-vips")) as unknown as {
    default: (options: { dynamicLibraries: string[] }) => Promise<Vips>;
  };
  return load({ dynamicLibraries: [] });
}
