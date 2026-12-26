import { API_PREFIX, type DesktopLinkCoreMessage, type RouteContract, routes } from "@fdash-app/contracts";
import type { ChannelPort } from "../../shared/channel-port.ts";
import type { CoreLink } from "../../shared/core-link/core-link.ts";
import type { OutgoingLinkStream } from "../../shared/core-link/outgoing-stream.ts";
import { Slots } from "./slots.ts";

/**
 * How many requests of the scheme may be open at once; more wait. Each may hold up to a stream's credit
 * (1 MiB) in this process while the page does not read, and one that waits holds nothing.
 */
export const MAX_OPEN_SCHEME_REQUESTS = 64;
/**
 * The answers that come in parts (the listing of a folder, ADR-0057) have places of their own, so entering a folder
 * never waits for pictures, media or downloads.
 */
const MAX_OPEN_LISTINGS = 64;
const LISTING_PATHS = new Set(
  Object.values<RouteContract>(routes)
    .filter((route) => route.items !== undefined)
    .map((route) => `${API_PREFIX}${route.path}`),
);

type SchemeHead = Extract<DesktopLinkCoreMessage, { type: "scheme.head" }>;

/**
 * Joins the windows' channels and the requests of the `fdash:` scheme with the link to a native core
 * (docs/progress/rust-desktop.md, option A1: in the main process). It uses neither Electron nor the
 * process of the core, so it can move into a utility process (A2) as it is.
 */
export class LinkRelay {
  readonly #link: CoreLink;
  readonly #ports = new Set<ChannelPort>();
  readonly #requests = new Map<number, (head: SchemeHead | undefined) => void>();
  readonly #slots = new Slots(MAX_OPEN_SCHEME_REQUESTS);
  readonly #listings = new Slots(MAX_OPEN_LISTINGS);
  #nextRequest = 1;
  #closed = false;

  constructor(link: CoreLink) {
    this.#link = link;
  }

  openWindow(windowId: string, port: ChannelPort): void {
    if (this.#closed) {
      port.close();
      return;
    }
    this.#ports.add(port);
    this.#link.openWindow(windowId, (text) => port.post(text));
    port.onMessage((message) => {
      if (typeof message === "string") this.#link.sendWindowText(windowId, message);
    });
    port.onClose(() => {
      this.#ports.delete(port);
      this.#link.closeWindow(windowId);
    });
  }

  /** The body of the answer is read from the link only as fast as the page takes it. */
  async fetch(request: Request): Promise<Response> {
    const slots = LISTING_PATHS.has(new URL(request.url).pathname) ? this.#listings : this.#slots;
    await slots.take();
    let holds = true;
    const free = (): void => {
      if (holds) slots.free();
      holds = false;
    };
    try {
      const response = await this.#answered(request);
      if (response.body !== null) {
        const { status, headers } = response;
        return new Response(whenEnded(response.body, free), { status, headers });
      }
      free();
      return response;
    } catch (error) {
      free();
      throw error;
    }
  }

  async #answered(request: Request): Promise<Response> {
    const { signal } = request;
    if (this.#closed || signal.aborted) return coreWentAway();
    const id = this.#nextRequest;
    this.#nextRequest += 1;
    const body = request.body === null ? undefined : this.#link.openStream();
    const answered = new Promise<SchemeHead | undefined>((resolve) => this.#requests.set(id, resolve));
    const giveUp = (): void => {
      this.#link.send({ type: "scheme.cancel", id });
      this.answer({ type: "scheme.head", id, status: 499, headers: [] });
    };
    signal.addEventListener("abort", giveUp, { once: true });
    this.#link.send({
      type: "scheme.request",
      id,
      method: request.method,
      url: request.url,
      headers: [...request.headers.entries()],
      ...(body === undefined ? {} : { body: body.id }),
    });
    if (body !== undefined && request.body !== null) void send(request.body, body);
    const head = await answered;
    signal.removeEventListener("abort", giveUp);
    if (head === undefined) return coreWentAway();
    const content = head.body === undefined ? null : this.#link.claimStream(head.body);
    if (!signal.aborted) {
      return new Response(content, { status: head.status, headers: head.headers });
    }
    await content?.cancel();
    return coreWentAway();
  }

  /** The core answered a request. */
  answer(head: SchemeHead): void {
    const answered = this.#requests.get(head.id);
    this.#requests.delete(head.id);
    if (answered !== undefined) answered(head);
    // Given up meanwhile: nobody reads the bytes.
    else if (head.body !== undefined) void this.#link.claimStream(head.body).cancel();
  }

  /** The link has ended: the pages see their channels close, and their requests fail. */
  close(): void {
    this.#closed = true;
    for (const port of this.#ports) port.close();
    this.#ports.clear();
    for (const answered of this.#requests.values()) answered(undefined);
    this.#requests.clear();
  }
}

/** `body`, and `ended` is called (perhaps twice) when it was read to its end, failed or is no longer wanted. */
function whenEnded(body: ReadableStream<Uint8Array>, ended: () => void): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  return new ReadableStream<Uint8Array>(
    {
      pull: async (controller) => {
        try {
          const part = await reader.read();
          if (!part.done) {
            controller.enqueue(part.value);
            return;
          }
          ended();
          controller.close();
        } catch (error) {
          ended();
          controller.error(error);
        }
      },
      cancel: (reason) => {
        ended();
        return reader.cancel(reason);
      },
    },
    // Nothing is read ahead: credit follows what the page takes.
    { highWaterMark: 0 },
  );
}

function coreWentAway(): Response {
  return new Response("The fdash core went away", { status: 502 });
}

async function send(body: ReadableStream<Uint8Array>, stream: OutgoingLinkStream): Promise<void> {
  const reader = body.getReader();
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      if (!(await stream.write(part.value))) {
        await reader.cancel();
        return;
      }
    }
    stream.end();
  } catch {
    // The page went away before the end of its upload.
    stream.abort();
  }
}
