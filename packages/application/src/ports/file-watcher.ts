import type { VfsPath } from "@fdash-app/domain";

export type Unsubscribe = () => void;

/**
 * Watches directories for changes. Only directories visible in open tabs are watched.
 *
 * Promises: changes are debounced per directory (250 ms in the default adapter); the listener gets
 * the watched directory, not the individual item; watching the same directory twice is reference
 * counted; failures to watch are logged by the adapter and simply produce no events.
 */
export interface FileWatcher {
  watch(dir: VfsPath, onChange: (dir: VfsPath) => void): Unsubscribe;
}
