// Loads a library as native code: in this folder, because only test fixtures may use `node:ffi`.
export const loadLibrary = async (library) => (await import("node:ffi")).dlopen(library, {});
