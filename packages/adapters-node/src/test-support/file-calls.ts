import { ASYNC_FS, type FsCalls } from "../vfs/fs-calls.ts";
import { synchronousFsFor } from "../vfs/synchronous-fs.ts";

/** Both ways a local root calls the filesystem; what it does must not depend on them. */
export const FILE_CALLS: readonly { readonly calls: string; readonly fs: () => FsCalls }[] = [
  { calls: "asynchronous", fs: () => ASYNC_FS },
  { calls: "synchronous", fs: () => synchronousFsFor(() => undefined)("media") },
];
