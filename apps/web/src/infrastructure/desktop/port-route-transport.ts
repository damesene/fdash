import { type RouteContract, routes, type SettingsSet } from "@fdash-app/contracts";
import type { RouteExchange, RouteTransport, TransportReply } from "../route-transport.ts";
import type { DesktopChannel } from "./desktop-channel.ts";

/** Each contract's route name: the channel names routes, it has no paths. */
const ROUTE_NAMES = new Map<RouteContract, string>(
  Object.entries(routes).map(([name, contract]) => [contract as RouteContract, name]),
);

/**
 * JSON routes over the desktop app's channel (ADR-0006): the request parts go to the core's API by
 * route name, as JSON text. A raw body (an upload) and an answer that comes in parts are not messages:
 * they go to `bytes`, the HTTP transport on the `fdash:` scheme, which streams them.
 */
export class PortRouteTransport implements RouteTransport {
  readonly #channel: DesktopChannel;
  readonly #bytes: RouteTransport;
  readonly #device: () => SettingsSet | undefined;

  constructor(
    channel: DesktopChannel,
    bytes: RouteTransport,
    /** The set of settings that holds on this device now (ADR-0053). */
    device: () => SettingsSet | undefined = () => undefined,
  ) {
    this.#channel = channel;
    this.#bytes = bytes;
    this.#device = device;
  }

  async send(exchange: RouteExchange, signal: AbortSignal): Promise<TransportReply> {
    if (exchange.raw !== undefined || exchange.contract.items !== undefined)
      return this.#bytes.send(exchange, signal);
    const route = ROUTE_NAMES.get(exchange.contract);
    if (route === undefined) return { reached: false, message: `Unknown route ${exchange.contract.path}` };
    const device = this.#device();
    const reply = await this.#channel.call(
      route,
      {
        ...(exchange.params === undefined ? {} : { params: { ...exchange.params } }),
        ...(exchange.query === undefined ? {} : { query: definedOnly(exchange.query) }),
        ...(exchange.body === undefined ? {} : { body: exchange.body }),
        ...(exchange.revision === undefined ? {} : { baseRevision: exchange.revision }),
        ...(exchange.key === undefined ? {} : { idempotencyKey: exchange.key }),
        ...(device === undefined ? {} : { device }),
      },
      signal,
    );
    if (reply === undefined)
      return { reached: false, message: "The core did not answer (restarting or closed)" };
    const { outcome } = reply;
    return {
      reached: true,
      ok: outcome.ok,
      status: outcome.ok ? 200 : 500,
      versions: reply.versions,
      json: async () => (outcome.ok ? outcome.value : outcome.error),
    };
  }
}

/** A query without its absent parameters, as `encodeQuery` drops them over HTTP. */
function definedOnly(query: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const defined: Record<string, string> = {};
  for (const [key, value] of Object.entries(query)) if (value !== undefined) defined[key] = value;
  return defined;
}
