import type { IncomingBinaryStream, WorkerEvent, WorkerStartRequest } from "@fdash-app/application";
import type { WorkerJob, WorkerRoot } from "@fdash-app/contracts";
import { toPathDto, toSegmentDto } from "@fdash-app/core-api/wire";
import { type DomainError, domainError, err, ok, type Result } from "@fdash-app/domain";
import { IncomingStreams, type StreamTimers } from "../plugins/incoming-streams.ts";
import { planPluginFields } from "./plugin-task-wire.ts";
import type { WorkerPluginTaskOptions } from "./worker-pool-options.ts";

/**
 * The supervisor's side of a download job (ADR-0033), kept apart from the plan job mechanics of
 * `SupervisedWorker`: the `download` job a worker starts and the one binary stream its file comes
 * on.
 */

/** The `download` job a worker starts; `undefined` when the request is no runnable download. */
export function downloadWorkerJob(
  request: WorkerStartRequest,
  roots: readonly WorkerRoot[],
  sandbox: WorkerPluginTaskOptions | undefined,
): WorkerJob | undefined {
  const { job, download } = request;
  if (job.kind !== "download" || download === undefined || sandbox === undefined) return undefined;
  const fields = planPluginFields({ ...request, planPlugins: download.plugins }, sandbox);
  if (fields.sandbox === undefined || fields.hello === undefined || fields.caller === undefined) {
    return undefined;
  }
  const [first, ...rest] = fields.plugins;
  if (first === undefined) return undefined;
  const [input, ...more] = download.run.sources;
  if (input === undefined) return undefined;
  return {
    kind: "download",
    id: job.id,
    attempt: job.attempt,
    operation: {
      pluginId: download.run.pluginId,
      operationId: download.run.operationId,
      inputs: [toPathDto(input), ...more.map(toPathDto)],
    },
    fileName: toSegmentDto(download.run.fileName),
    roots: [...roots],
    plugins: [first, ...rest],
    sandbox: fields.sandbox,
    hello: fields.hello,
    caller: fields.caller,
  };
}

/**
 * The file stream of a download job's worker: the worker announces it once (`download`); it is
 * handed on as the `download` event when it arrives on the link. The worker's exit is reported
 * only after a stream announced before it was handed on (`settled`), so the coordinator never sees
 * the job end before its file.
 */
export class DownloadStream {
  readonly #streams: IncomingStreams;
  readonly #isDownload: boolean;
  #announced = false;
  #taken: Promise<void> = Promise.resolve();

  constructor(
    link: {
      onStream(listener: (stream: IncomingBinaryStream) => void): void;
      onDisconnect(listener: () => void): void;
    },
    timers: StreamTimers,
    isDownload: boolean,
  ) {
    this.#streams = new IncomingStreams(link, timers);
    this.#isDownload = isDownload;
    link.onDisconnect(() => this.#streams.close());
  }

  /** The worker announced its file on stream `id`. */
  announce(id: number, emit: (event: WorkerEvent) => void): Result<void, DomainError> {
    if (!this.#isDownload) {
      return err(domainError("PROTOCOL_ERROR", "A download stream in a job that is no download"));
    }
    if (this.#announced) {
      return err(domainError("PROTOCOL_ERROR", "The worker announced the download's file twice"));
    }
    this.#announced = true;
    this.#taken = this.#streams.take(id).then((stream) => {
      if (stream !== undefined) emit({ type: "download", stream });
    });
    return ok();
  }

  /** Resolves once an announced stream was handed on, or will never come. */
  settled(): Promise<void> {
    return this.#taken;
  }
}
