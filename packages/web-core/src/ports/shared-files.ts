import type { UploadFile } from "./core-client.ts";

/**
 * Files another app shared with fdash (brief 11.9, `share_target`). In the browser the service
 * worker receives them and keeps them until the app takes them; a desktop shell can implement this
 * natively. Every method is safe to call when sharing is unavailable: there is then no share.
 */
export interface SharedFilesSource {
  /** The share the app was opened for, or `null` when it was opened normally. */
  pendingShare(): string | null;
  /** The files of share `id`, in the order they were shared; empty when they are gone. */
  take(id: string): Promise<readonly UploadFile[]>;
  /** Forgets share `id`: its stored files are removed and the app no longer reports it pending. */
  discard(id: string): Promise<void>;
}
