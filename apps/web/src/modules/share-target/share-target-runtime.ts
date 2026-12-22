import { handleShare, type ShareOutcome } from "@fdash-app/web-core";
import type { ModuleHost } from "../web-module.ts";

/**
 * When the app was opened by another app sharing files with it (the PWA share target, brief 11.9),
 * asks in the folder picker where they go, where only writable folders can be chosen, and uploads
 * them there; cancelling the picker discards them. Runs once per page load, as soon as the shell
 * is up, maybe before the roots have loaded, so the picker asks the host's latest `isWritable`.
 * Resolves to how the share ended, `null` when there was none or it was handled already.
 */
export class ShareTargetRuntime {
  readonly #host: ModuleHost;
  #started = false;

  constructor(host: ModuleHost) {
    this.#host = host;
  }

  start(): Promise<ShareOutcome | null> {
    if (this.#started) return Promise.resolve(null);
    const host = this.#host;
    const id = host.sharedFiles.pendingShare();
    if (id === null) return Promise.resolve(null);
    this.#started = true;
    return handleShare(
      host.sharedFiles,
      id,
      (files) =>
        host.pickFolder({
          title: host.t("shareTarget.pickerTitle", { count: files.length }),
          canChoose: (path) => host.isWritable(path),
        }),
      (dir, files) => host.upload(dir, files),
    );
  }
}
