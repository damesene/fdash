import type { SchemeRequest } from "@fdash-app/contracts";
import { ByteChannel } from "../shared/byte-channel.ts";
import type { ChannelPort } from "../shared/channel-port.ts";

/**
 * Sends a scheme request to the core with a new port for its bodies; `undefined` while the core is
 * not running (between a crash and its restart).
 */
export type SchemeRequestSender = (request: SchemeRequest) => Promise<ChannelPort | undefined>;

/** Statuses whose response has no body (the fetch API refuses one). */
const NULL_BODY = new Set([101, 103, 204, 205, 304]);

/**
 * The Electron main process's side of the `fdash:` scheme (`protocol.handle`): each request goes
 * to the core with a port of its own, its body streamed in byte frames and the response streamed
 * back the same way (`ByteChannel`), so the main process holds at most a few frames of any body
 * and never reads files itself. A request the page abandons cancels the core's work.
 */
export function schemeFetch(send: SchemeRequestSender): (request: Request) => Promise<Response> {
  return async (request) => {
    const port = await send({
      type: "request",
      method: request.method,
      url: request.url,
      headers: [...request.headers.entries()],
      body: request.body !== null,
    });
    if (port === undefined) return new Response("The fdash core is not running", { status: 503 });
    return new Promise<Response>((resolve) => {
      let answered = false;
      const channel = new ByteChannel(port, {
        onHead: (head) => {
          answered = true;
          const nullBody = NULL_BODY.has(head.status) || request.method === "HEAD";
          if (nullBody) void channel.incoming.cancel();
          const body = nullBody ? null : closingWhenDone(channel);
          resolve(
            new Response(body, {
              status: head.status,
              headers: new Headers(head.headers.map(([name, value]) => [name, value])),
            }),
          );
        },
      });
      port.onClose(() => {
        if (!answered) resolve(new Response("The fdash core went away", { status: 502 }));
      });
      request.signal.addEventListener("abort", () => channel.close(), { once: true });
      if (request.body !== null) void channel.send(request.body);
    });
  };
}

/** The response body: read straight from the channel (no buffer of its own), closed at its end. */
function closingWhenDone(channel: ByteChannel): ReadableStream<Uint8Array> {
  const reader = channel.incoming.getReader();
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const next = await reader.read();
          if (next.done) {
            controller.close();
            channel.close();
          } else {
            controller.enqueue(next.value);
          }
        } catch (error) {
          controller.error(error);
          channel.close();
        }
      },
      cancel: async () => {
        await reader.cancel();
        channel.close();
      },
    },
    { highWaterMark: 0 },
  );
}
