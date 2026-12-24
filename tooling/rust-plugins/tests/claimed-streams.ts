import type { FramedTransport } from "../../../apps/plugin-host/src/link/framed-transport.ts";
import type { IncomingBinaryStream } from "../../../apps/plugin-host/src/link/message-transport.ts";

/** The streams that arrive on a link, by number: one may arrive before or after the message that names it. */
export function claimedStreams(link: FramedTransport) {
  const streams = new Map<number, PromiseWithResolvers<IncomingBinaryStream>>();
  const of = (id: number) => {
    const known = streams.get(id) ?? Promise.withResolvers<IncomingBinaryStream>();
    // Nobody may be waiting for it when the link ends.
    known.promise.catch(() => undefined);
    streams.set(id, known);
    return known;
  };
  link.onStream((stream) => of(stream.id).resolve(stream));
  link.onDisconnect(() => {
    for (const stream of streams.values()) stream.reject(new Error("the stream never came"));
  });
  return {
    async take(id: number): Promise<IncomingBinaryStream> {
      const stream = await of(id).promise;
      streams.delete(id);
      return stream;
    },
  };
}
