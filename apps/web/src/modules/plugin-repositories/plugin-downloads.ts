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
  /** A checked package nobody was asked about yet; it waits for the plugins page. */
  readonly staged: KeptPackage | null;
}

interface KeptPackage {
  readonly download: PluginDownload;
  readonly package: StagedPluginDto;
  readonly arrivedAt: number;
}

/**
 * The download of a package and its result, kept outside the components: both outlive the plugins page being closed.
 */
export class PluginDownloads {
  readonly #host: ModuleHost;
  readonly #listeners = new Set<() => void>();
  #state: DownloadState = { running: null, failure: null, staged: null };

  constructor(host: ModuleHost) {
    this.#host = host;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  readonly state = (): DownloadState => this.#state;

  /** The downloaded package, to ask the owner about it; answered once. One the core has discarded meanwhile fails. */
  takeStaged(): StagedPluginDto | null {
    const { staged } = this.#state;
    if (staged === null) return null;
    const { download, arrivedAt } = staged;
    const { expiresAt } = staged.package;
    // One that is over when it arrives says that this device has another time than the core, which then decides.
    if (arrivedAt < expiresAt && Date.now() >= expiresAt) {
      const text = this.#host.t("pluginRepositories.expired", { version: download.version });
      this.#set({ ...this.#state, staged: null, failure: { key: download.key, text } });
      return null;
    }
    this.#set({ ...this.#state, staged: null });
    return staged.package;
  }

  /** Has the core download and check the version; `staged` then has the package to confirm. */
  async start(download: PluginDownload): Promise<void> {
    if (this.#state.running !== null) return;
    this.#set({ ...this.#state, running: download, failure: null });
    const { client, t } = this.#host;
    const { key, repositoryId, pluginId, version } = download;
    const result = await client.downloadPlugin({
      params: { id: repositoryId },
      body: { pluginId, version },
    });
    if (result.ok) {
      const staged = { download, package: result.value, arrivedAt: Date.now() };
      this.#set({ running: null, failure: null, staged });
      return;
    }
    const problem = downloadProblem(result.error);
    const reason = problem === null ? errorText(t, result.error) : t(problem.key);
    const failure = { key, text: t("pluginRepositories.failed", { reason }) };
    this.#set({ ...this.#state, running: null, failure });
  }

  #set(state: DownloadState): void {
    this.#state = state;
    for (const listener of this.#listeners) listener();
  }
}
