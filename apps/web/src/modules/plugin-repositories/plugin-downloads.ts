import type { StagedPluginDto } from "@fdash-app/contracts";
import { downloadProblem } from "@fdash-app/web-core";
import { errorText } from "../../features/errors/error-text.ts";
import type { ModuleHost } from "../web-module.ts";

/** The version to download, and the entry it was asked for in (`AvailablePlugin.key`). */
export interface PluginDownload {
  readonly key: string;
  readonly repositoryId: string;
  readonly pluginId: string;
  readonly version: string;
}

export interface DownloadState {
  /** The download that runs now; one at a time. */
  readonly running: PluginDownload | null;
  /** Why the last one failed, shown in its entry. */
  readonly failure: { readonly key: string; readonly text: string } | null;
}

/** The download of a package, kept outside the components so it goes on while another tab is shown. */
export class PluginDownloads {
  readonly #host: ModuleHost;
  readonly #listeners = new Set<() => void>();
  #state: DownloadState = { running: null, failure: null };

  constructor(host: ModuleHost) {
    this.#host = host;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  readonly state = (): DownloadState => this.#state;

  /** Has the core download and check the version; `onStaged` then asks the owner to confirm it. */
  async start(download: PluginDownload, onStaged: (staged: StagedPluginDto) => void): Promise<void> {
    if (this.#state.running !== null) return;
    this.#set({ running: download, failure: null });
    const { client, t } = this.#host;
    const { key, repositoryId, pluginId, version } = download;
    const result = await client.downloadPlugin({
      params: { id: repositoryId },
      body: { pluginId, version },
    });
    if (result.ok) {
      this.#set({ running: null, failure: null });
      onStaged(result.value);
      return;
    }
    const problem = downloadProblem(result.error);
    const reason = problem === null ? errorText(t, result.error) : t(problem.key);
    this.#set({ running: null, failure: { key, text: t("pluginRepositories.failed", { reason }) } });
  }

  #set(state: DownloadState): void {
    this.#state = state;
    for (const listener of this.#listeners) listener();
  }
}
