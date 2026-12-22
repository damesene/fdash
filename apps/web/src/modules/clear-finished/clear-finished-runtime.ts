import { clearFinishedCommands } from "@fdash-app/web-core";
import { createElement, type ReactNode } from "react";
import { errorText } from "../../features/errors/error-text.ts";
import type { ModuleHost, ModuleInstance } from "../web-module.ts";
import { ClearFinishedButton } from "./clear-finished-button.tsx";

/**
 * "Clear finished" in the shell (ADR-0031): the command asks the core to remove the done and
 * cancelled jobs (`CoreClient.clearFinishedJobs`); the core announces each removed job
 * (`job.removed`) and the jobs are read again as well, so the list matches the core even when an
 * event was missed. A failure shows in the status line. The button sits on the jobs list's
 * heading row.
 */
export class ClearFinishedRuntime implements ModuleInstance {
  readonly #host: ModuleHost;
  readonly commands: ReturnType<typeof clearFinishedCommands>;

  constructor(host: ModuleHost) {
    this.#host = host;
    this.commands = clearFinishedCommands({ jobs: host.jobs, clear: () => void this.#clear() });
  }

  readonly subscribe = (): (() => void) => () => undefined;

  readonly jobsHeading = (): ReactNode => createElement(ClearFinishedButton, { host: this.#host });

  async #clear(): Promise<void> {
    const { client, t, notify, reloadJobs } = this.#host;
    const result = await client.clearFinishedJobs();
    if (!result.ok) {
      notify(t("jobs.actionFailed", { message: errorText(t, result.error) }), "error");
      return;
    }
    reloadJobs();
  }
}
