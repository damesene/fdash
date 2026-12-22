import type { IncomingBinaryStream } from "@fdash-app/application";
import type { WorkerJob } from "@fdash-app/contracts";
import type { WriteFileContents } from "@fdash-app/core-api/wire";
import { type DomainError, domainError, err, ok, type Result } from "@fdash-app/domain";

/** Claims an incoming binary stream by id; `undefined` when it never arrives (link gone). */
export type TakeStream = (id: number) => Promise<IncomingBinaryStream | undefined>;

/**
 * The `writeFile` contents of a plan job (P-13, worker protocol 6): the plan names each one's size
 * and digest, the bytes come on the binary streams `writeFileStreams` names, one per `writeFile`
 * operation. A content longer than announced is refused while it arrives; `planFromDto` checks the
 * size and digest of what was received.
 */
export async function receiveWriteFileContents(
  job: Extract<WorkerJob, { kind: "plan" }>,
  take: TakeStream,
): Promise<Result<WriteFileContents, DomainError>> {
  const byIndex = new Map(job.writeFileStreams.map((entry) => [entry.operationIndex, entry.stream]));
  const expected = job.plan.operations.flatMap((operation, index) =>
    operation.type === "writeFile" ? [{ index, size: operation.size }] : [],
  );
  if (byIndex.size !== job.writeFileStreams.length || byIndex.size !== expected.length) {
    return err(domainError("PROTOCOL_ERROR", "The writeFile streams do not match the plan"));
  }
  const contents = new Map<number, Uint8Array>();
  for (const { index, size } of expected) {
    const id = byIndex.get(index);
    if (id === undefined) {
      return err(domainError("PROTOCOL_ERROR", "A writeFile operation has no content stream"));
    }
    const content = await readContent(await take(id), size);
    if (!content.ok) return content;
    contents.set(index, content.value);
  }
  return ok(contents);
}

async function readContent(
  stream: IncomingBinaryStream | undefined,
  size: number,
): Promise<Result<Uint8Array, DomainError>> {
  if (stream === undefined) {
    return err(domainError("IO_ERROR", "The content of a writeFile operation did not arrive"));
  }
  const content = new Uint8Array(size);
  let received = 0;
  try {
    for await (const chunk of stream) {
      if (received + chunk.byteLength > size) {
        stream.cancel();
        return err(domainError("PROTOCOL_ERROR", "The content of a writeFile operation is too long"));
      }
      content.set(chunk, received);
      received += chunk.byteLength;
    }
  } catch (error) {
    return err(
      domainError("IO_ERROR", "The content of a writeFile operation did not arrive", {
        reason: String(error),
      }),
    );
  }
  return ok(received === size ? content : content.subarray(0, received));
}
