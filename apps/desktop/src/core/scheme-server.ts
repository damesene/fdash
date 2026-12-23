import type { SchemeRequest } from "@fdash-app/contracts";
import type { FetchHandler } from "@fdash-app/server/core-host";
import { ByteChannel } from "../shared/byte-channel.ts";
import type { ChannelPort } from "../shared/channel-port.ts";

async function* nothing(): AsyncGenerator<Uint8Array> {
  // A request without a body yields no bytes.
}

/**
 * The core's side of one `fdash:` scheme request: rebuilds the fetch `Request` (its body read from
 * the port's byte frames), answers it with the core's fetch transport and streams the response
 * back. The main process going away or cancelling aborts the request, which cancels the core's
 * work (a rendition, a download job) and releases the file.
 */
export async function serveSchemeRequest(
  port: ChannelPort,
  scheme: SchemeRequest,
  handle: FetchHandler,
  onError: (error: unknown) => void,
): Promise<void> {
  const abort = new AbortController();
  const channel = new ByteChannel(port, { onCancel: () => abort.abort() });
  port.onClose(() => abort.abort());
  let response: Response;
  try {
    const request = new Request(scheme.url, {
      method: scheme.method,
      headers: scheme.headers.map(([name, value]): [string, string] => [name, value]),
      signal: abort.signal,
      ...(scheme.body ? { body: channel.incoming, duplex: "half" } : {}),
    });
    response = await handle(request);
  } catch (error) {
    onError(error);
    response = new Response("Internal error", { status: 500 });
  }
  channel.head({ status: response.status, headers: [...response.headers.entries()] });
  const completed = await channel.send(response.body ?? nothing());
  // The requesting side closes the port once it read the end; a cancelled one is closed here.
  if (!completed) channel.close();
}
