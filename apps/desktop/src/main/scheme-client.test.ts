import { MessageChannel } from "node:worker_threads";
import { BYTE_FRAME_MAX_BYTES, BYTE_FRAME_WINDOW, type SchemeRequest } from "@fdash-app/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { serveSchemeRequest } from "../core/scheme-server.ts";
import { type ChannelMessage, type ChannelPort, nodeChannel } from "../shared/channel-port.ts";
import { schemeFetch } from "./scheme-client.ts";

const opened: MessageChannel[] = [];
afterEach(() => {
  for (const channel of opened.splice(0)) {
    channel.port1.close();
    channel.port2.close();
  }
});

/** Records every message a port sends (the main process's side), to check the frames. */
function recorded(port: ChannelPort, log: ChannelMessage[]): ChannelPort {
  return {
    ...port,
    post: (message) => {
      log.push(message);
      port.post(message);
    },
  };
}

/**
 * The main process's scheme handler against the core's, joined by Node message ports instead of
 * Electron's (same frames): `handle` plays the core's fetch transport.
 */
function joined(handle: (request: Request) => Promise<Response>, coreLog: ChannelMessage[] = []) {
  const requests: SchemeRequest[] = [];
  const fetchScheme = schemeFetch(async (request) => {
    requests.push(request);
    const channel = new MessageChannel();
    opened.push(channel);
    void serveSchemeRequest(recorded(nodeChannel(channel.port2), coreLog), request, handle, () => undefined);
    return nodeChannel(channel.port1);
  });
  return { fetchScheme, requests };
}

const bytes = (count: number, seed = 0) =>
  Uint8Array.from({ length: count }, (_, index) => (index + seed) % 251);

describe("the fdash: scheme between the main process and the core", () => {
  it("forwards method, URL and headers and streams a large response in bounded frames", async () => {
    const big = bytes(3 * BYTE_FRAME_MAX_BYTES + 1234);
    const coreLog: ChannelMessage[] = [];
    const { fetchScheme, requests } = joined(
      async (request) =>
        new Response(big, {
          status: 206,
          headers: {
            "content-type": "video/mp4",
            "x-seen": `${request.method} ${request.headers.get("range")}`,
          },
        }),
      coreLog,
    );
    const response = await fetchScheme(
      new Request("fdash://app/api/v1/fs/content?path=x", { headers: { range: "bytes=0-" } }),
    );
    expect(requests[0]).toMatchObject({
      method: "GET",
      url: "fdash://app/api/v1/fs/content?path=x",
      body: false,
    });
    expect(response.status).toBe(206);
    expect(response.headers.get("x-seen")).toBe("GET bytes=0-");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(big);
    const frames = coreLog.filter((message): message is Uint8Array => typeof message !== "string");
    expect(frames.every((frame) => frame.byteLength <= BYTE_FRAME_MAX_BYTES)).toBe(true);
    expect(frames.reduce((sum, frame) => sum + frame.byteLength, 0)).toBe(big.byteLength);
  });

  it("sends no more frames than the window until the reader consumes them", async () => {
    let produced = 0;
    const source = new ReadableStream<Uint8Array>({
      pull(controller) {
        produced += 1;
        if (produced > 50) controller.close();
        else controller.enqueue(bytes(BYTE_FRAME_MAX_BYTES));
      },
    });
    const coreLog: ChannelMessage[] = [];
    const { fetchScheme } = joined(async () => new Response(source), coreLog);
    const response = await fetchScheme(new Request("fdash://app/big"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const sentBeforeReading = coreLog.filter((message) => typeof message !== "string").length;
    expect(sentBeforeReading).toBeLessThanOrEqual(BYTE_FRAME_WINDOW);
    const reader = response.body?.getReader();
    await reader?.read();
    await reader?.cancel();
    await new Promise((resolve) => setTimeout(resolve, 50));
    // Cancelled: the source stopped far before its end and was released.
    expect(produced).toBeLessThan(20);
  });

  it("streams a request body to the core and answers its JSON", async () => {
    const upload = bytes(BYTE_FRAME_MAX_BYTES + 10, 7);
    const { fetchScheme, requests } = joined(async (request) => {
      const received = new Uint8Array(await request.arrayBuffer());
      return Response.json({
        size: received.byteLength,
        same: received.every((value, index) => value === upload[index]),
      });
    });
    const response = await fetchScheme(
      new Request("fdash://app/api/v1/fs/upload", {
        method: "PUT",
        body: upload,
        duplex: "half",
      }),
    );
    expect(requests[0]?.body).toBe(true);
    expect(await response.json()).toEqual({ size: upload.byteLength, same: true });
  });

  it("answers HEAD and 204 without a body, and a failing core with 500", async () => {
    const { fetchScheme } = joined(async (request) => {
      if (request.url.endsWith("/broken")) throw new Error("bug");
      return new Response(null, {
        status: request.method === "HEAD" ? 200 : 204,
        headers: { "content-length": "5" },
      });
    });
    const head = await fetchScheme(new Request("fdash://app/file", { method: "HEAD" }));
    expect(head.status).toBe(200);
    expect(head.body).toBeNull();
    expect((await fetchScheme(new Request("fdash://app/none", { method: "DELETE" }))).status).toBe(204);
    expect((await fetchScheme(new Request("fdash://app/broken"))).status).toBe(500);
  });

  it("answers 503 while the core is not running", async () => {
    const response = await schemeFetch(async () => undefined)(new Request("fdash://app/"));
    expect(response.status).toBe(503);
  });
});
