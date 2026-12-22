import type { Logger, OutgoingBinaryStream } from "@fdash-app/application";
import type { WriteFileStream } from "@fdash-app/contracts";
import type { JobId, Plan } from "@fdash-app/domain";

/** One `writeFile` content to send, on the stream the worker's `start` message names. */
interface PendingContent {
  readonly stream: OutgoingBinaryStream;
  readonly content: Uint8Array;
}

/**
 * The supervisor's side of `writeFile` content (P-13, worker protocol 6): plan DTOs carry only a
 * size and a digest, and the bytes go to the worker on one binary stream per operation, never in a
 * JSON message (principle 15). The streams are opened before `start` so it can name them, and
 * written right after it.
 */
export class WriteFileContentStreams {
  readonly #pending: PendingContent[] = [];
  readonly announced: readonly WriteFileStream[];

  constructor(plan: Plan, openStream: () => OutgoingBinaryStream) {
    const announced: WriteFileStream[] = [];
    for (const [operationIndex, operation] of plan.operations.entries()) {
      if (operation.type !== "writeFile") continue;
      const stream = openStream();
      announced.push({ operationIndex, stream: stream.id });
      this.#pending.push({ stream, content: operation.content });
    }
    this.announced = announced;
  }

  /** Writes every content and ends its stream; a link that is gone is logged, not thrown. */
  async send(logger: Logger, jobId: JobId): Promise<void> {
    for (const { stream, content } of this.#pending.splice(0)) {
      try {
        if (content.byteLength > 0) await stream.write(content);
        await stream.end();
      } catch (error) {
        logger.warn("Could not send writeFile content to the worker", { jobId, reason: String(error) });
        return;
      }
    }
  }
}
