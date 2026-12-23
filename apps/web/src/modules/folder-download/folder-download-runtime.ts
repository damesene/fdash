import { FOLDER_DOWNLOAD_DATA, formatSegmentDisplay, type VfsPathDto } from "@fdash-app/contracts";
import { type DownloadFormat, downloadFormats, folderDownloadCommands } from "@fdash-app/web-core";
import { createElement, type ReactNode } from "react";
import { errorText } from "../../features/errors/error-text.ts";
import type { ModuleHost, ModuleInstance } from "../web-module.ts";
import { DownloadAsDialog } from "./download-as-dialog.tsx";
import { DownloadFormatsCard } from "./download-formats-card.tsx";

/**
 * Folder download in the shell (ADR-0033): Download of a folder or several items creates a
 * download job in the core and has the browser fetch its file; the job packs it with the
 * chosen plugin while the browser receives it. "Download as…" asks for the format; "Always use"
 * keeps the choice in the per-user data store. Behaviour is web-core's (`modules/folder-download`).
 */
export class FolderDownloadRuntime implements ModuleInstance {
  readonly host: ModuleHost;
  readonly #choice;
  readonly #listeners = new Set<() => void>();
  #stopChoice: (() => void) | null = null;
  /** The items "Download as…" asks a format for; `null` while it is closed. */
  #asking: readonly VfsPathDto[] | null = null;
  readonly commands: ReturnType<typeof folderDownloadCommands>;

  constructor(host: ModuleHost) {
    this.host = host;
    this.#choice = host.userData.document(FOLDER_DOWNLOAD_DATA);
    this.commands = folderDownloadCommands({
      formats: () => this.formats(),
      download: (sources, format) => this.download(sources, format),
      chooseFormat: (sources) => this.ask(sources),
    });
  }

  /** Opens "Download as…" for the items. */
  ask(sources: readonly VfsPathDto[]): void {
    this.#asking = sources;
    this.#changed();
  }

  /** The formats the enabled plugins offer, the user's default first. */
  formats(): readonly DownloadFormat[] {
    return downloadFormats(this.host.plugins(), this.#choice.value.defaultFormat);
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    this.#stopChoice ??= this.#choice.subscribe(() => this.#changed());
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size === 0) {
        this.#stopChoice?.();
        this.#stopChoice = null;
      }
    };
  };

  readonly overlay = (): ReactNode => {
    const asking = this.#asking;
    if (asking === null) return null;
    const [first] = asking;
    const what =
      asking.length === 1 && first !== undefined
        ? formatSegmentDisplay(first.segments.at(-1) ?? "")
        : this.host.t("folderDownload.items", { count: asking.length });
    return createElement(DownloadAsDialog, {
      t: this.host.t,
      what,
      formats: this.formats(),
      onChoose: (format, always) => this.choose(format, always),
      onClose: () => this.closeChooser(),
    });
  };

  /** The formats on the "File types" page, the one Download uses marked. */
  readonly fileTypesSection = (): ReactNode =>
    createElement(DownloadFormatsCard, { t: this.host.t, formats: this.formats() });

  /** Starts the download: the job in the core, then the browser fetches its file. */
  download(sources: readonly VfsPathDto[], format: DownloadFormat): void {
    const { client } = this.host;
    void client
      .createDownloadJob({
        body: {
          sources: [...sources],
          pluginId: format.pluginId,
          operationId: format.operationId,
        },
      })
      .then((result) => {
        if (!result.ok) {
          this.host.notify(
            this.host.t("folderDownload.failed", { message: errorText(this.host.t, result.error) }),
            "error",
          );
          return;
        }
        this.host.download(client.downloadJobUrl(result.value.id));
        this.host.reloadJobs();
      });
  }

  /** A format chosen in "Download as…": downloads in it, and keeps it as the default with `always`. */
  choose(format: DownloadFormat, always: boolean): void {
    const sources = this.#asking;
    this.closeChooser();
    if (sources !== null) this.download(sources, format);
    if (!always) return;
    const defaultFormat = { pluginId: format.pluginId, operationId: format.operationId };
    void this.#choice
      .change(() => ({ defaultFormat }))
      .then((error) => {
        if (error !== null) {
          this.host.notify(
            this.host.t("folderDownload.saveFailed", { message: errorText(this.host.t, error) }),
            "error",
          );
        }
      });
  }

  closeChooser(): void {
    this.#asking = null;
    this.#changed();
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }
}
