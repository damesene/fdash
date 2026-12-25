import {
  API_PREFIX,
  type RouteContract,
  routes,
  WsClientMessageSchema,
  WsServerMessageSchema,
} from "@fdash-app/contracts";
import { loadModel, methodName, readWitSources } from "@fdash-app/wit-codegen";

/** The names of the parts of the API that a complete run of the suite must use. */
export const routePart = (name: string) => `route ${name}`;
export const eventPart = (type: string) => `event ${type}`;
export const clientMessagePart = (type: string) => `client message ${type}`;
/** A function of the WIT: one a plugin exports, or one it imports. */
export const pluginPart = (role: string, method: string) => `plugin ${role} ${method}`;

/**
 * Every route, event and message of a client, and every function of the plugin interface. The calls of a plugin's
 * page are not here: they need a browser (`e2e/desktop-page-api.spec.ts`).
 */
export async function apiParts(): Promise<readonly string[]> {
  const { interfaces } = loadModel(await readWitSources());
  return [
    ...Object.keys(routes).map(routePart),
    ...WsServerMessageSchema.options.map(({ shape }) => eventPart(shape.type.value)),
    ...WsClientMessageSchema.options.map(({ shape }) => clientMessagePart(shape.type.value)),
    ...interfaces.flatMap(({ funcs, name, role }) =>
      funcs.map((func) => pluginPart(role, methodName(name, func.name))),
    ),
  ];
}

/** The route that serves a request, by its name; `undefined` for an address that is none. */
export function routeOf(method: string, target: string): string | undefined {
  const [path = ""] = target.split("?");
  const segments = path.replace(API_PREFIX, "").split("/");
  const matching = Object.entries<RouteContract>(routes).filter(
    ([, route]) => route.method === method && fits(route.path.split("/"), segments),
  );
  // `/jobs/drafts` is no job: the route with the fewest parameters serves it.
  const parameters = ([, { path: pattern }]: (typeof matching)[number]) => pattern.split("/:").length;
  return matching.sort((a, b) => parameters(a) - parameters(b))[0]?.[0];
}

function fits(pattern: readonly string[], segments: readonly string[]): boolean {
  const open = pattern.at(-1) === "*";
  if (open ? segments.length < pattern.length : segments.length !== pattern.length) return false;
  return pattern.every((part, index) => part === "*" || part.startsWith(":") || part === segments[index]);
}
