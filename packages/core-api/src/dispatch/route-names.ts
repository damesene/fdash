import { type RouteName, routes } from "@fdash-app/contracts";
import type { JsonRouteName, StreamRouteName } from "./api-types.ts";

const ROUTE_NAMES = Object.keys(routes) as RouteName[];

/** Routes `CoreApi.handle` serves: every route of the contracts whose body is not raw bytes. */
export const JSON_ROUTE_NAMES: readonly JsonRouteName[] = ROUTE_NAMES.filter(
  (name): name is JsonRouteName => !("streaming" in routes[name]),
);

/** Routes whose bytes the transport streams around `CoreApi.prepare` and `CoreApi.streams`. */
export const STREAM_ROUTE_NAMES: readonly StreamRouteName[] = ROUTE_NAMES.filter(
  (name): name is StreamRouteName => "streaming" in routes[name],
);
