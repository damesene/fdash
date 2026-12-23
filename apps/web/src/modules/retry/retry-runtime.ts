import type { JobDto } from "@fdash-app/contracts";
import { retryCommands } from "@fdash-app/web-core";
import { errorText } from "../../features/errors/error-text.ts";
import type { ModuleHost, ModuleInstance } from "../web-module.ts";

/**
 * Retry in the shell (ADR-0031): the command resumes an interrupted job (`CoreClient.resumeJob`)
 * or runs a failed one again as a new job (`CoreClient.retryJob`), then reads the jobs again; a
 * failure shows in the status line. Its glyph and card button are web-core's job action
 * (`RETRY_MODULE.jobActions`), drawn by the shell's jobs bar, list and cards.
 */
export class RetryRuntime implements ModuleInstance {
  readonly #host: ModuleHost;
  readonly commands: ReturnType<typeof retryCommands>;

  constructor(host: ModuleHost) {
    this.#host = host;
    this.commands = retryCommands({ jobs: host.jobs, retry: (job) => void this.#retry(job) });
  }

  readonly subscribe = (): (() => void) => () => undefined;

  async #retry(job: JobDto): Promise<void> {
    const { client, t, notify, reloadJobs } = this.#host;
    const result =
      job.status === "interrupted"
        ? await client.resumeJob({ params: { id: job.id } })
        : await client.retryJob({ params: { id: job.id } });
    if (!result.ok) {
      notify(t("jobs.actionFailed", { message: errorText(t, result.error) }), "error");
      return;
    }
    reloadJobs();
  }
}
