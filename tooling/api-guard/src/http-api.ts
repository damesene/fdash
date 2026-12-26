import * as contracts from "@fdash-app/contracts";
import type { CurrentApi } from "./judge.ts";
import { SchemaReader } from "./schema-reader.ts";
import { type ApiShape, type JsonSchema, shapeOf } from "./shape.ts";

/** The HTTP and WebSocket API (ADR-0015). Only its newest version is served: a client of another line loads itself again. */
export const httpApi = (): CurrentApi => ({
  title: "HTTP API",
  version: contracts.API_VERSION,
  supported: [contracts.API_VERSION],
  versionIn: "API_VERSION in packages/contracts/src/versioning.ts",
  supportedIn: "API_VERSION (packages/contracts/src/versioning.ts)",
  shape: httpApiShape(),
});

function httpApiShape(): ApiShape {
  const schemas = new SchemaReader(contracts);
  const facts: Record<string, string> = {
    "address prefix": contracts.API_PREFIX,
    "header of a change": `${contracts.CSRF_HEADER}: ${contracts.CSRF_HEADER_VALUE}`,
    "header of a repeated change": `${contracts.IDEMPOTENCY_KEY_HEADER}: ${contracts.IDEMPOTENCY_KEY_PATTERN.source}`,
    "header of a revision": `if-match: ${contracts.revisionTag(7)}`,
    "header of the kind of device": `${contracts.DEVICE_KIND_HEADER}: ${contracts.DEVICE_KIND_PATTERN.source}`,
    "headers of versions": `${contracts.API_VERSION_HEADER}, ${contracts.BUILD_VERSION_HEADER}`,
  };
  const takes: Record<string, JsonSchema> = {};
  const gives: Record<string, JsonSchema> = { "every refusal": schemas.read(contracts.ApiErrorSchema) };
  for (const route of Object.values<contracts.RouteContract>(contracts.routes)) {
    const name = `${route.method} ${route.path}`;
    facts[name] = routeText(route);
    for (const part of ["params", "query", "body"] as const)
      if (route[part] !== undefined) takes[`${name}, ${part}`] = schemas.read(route[part]);
    if (route.bodyLimitBytes !== undefined)
      takes[`${name}, body in bytes`] = { maximum: route.bodyLimitBytes };
    if (route.response !== null) gives[`${name}, answer`] = schemas.read(route.response);
    if (route.items !== undefined) gives[`${name}, each line of the answer`] = schemas.read(route.items);
  }
  // The routes carry them as any JSON.
  for (const { key, limits, schema, shape } of contracts.USER_DATA_DEFINITIONS) {
    facts[`user data ${key}`] = shape;
    takes[`user data ${key}`] = schemas.read(schema);
    if (limits.maxItems !== undefined) takes[`user data ${key}, items`] = { maximum: limits.maxItems };
    gives[`user data ${key}`] = schemas.read(schema);
  }
  takes["message of a client"] = schemas.read(contracts.WsClientMessageSchema);
  const events: Record<string, { version: number; payload: JsonSchema }> = {};
  for (const { shape } of contracts.WsServerMessageSchema.options)
    events[shape.type.value] = { version: shape.version.value, payload: schemas.read(shape.payload) };
  return shapeOf({ facts, takes, gives, events, types: schemas.types });
}

/** What a client must know of a route besides its schemas. */
function routeText(route: contracts.RouteContract): string {
  const { identity, items, mutating, response, revision, streaming } = route;
  const bytes = items === undefined ? "bytes" : "JSON lines";
  const answer = streaming === "response" ? bytes : response === null ? "nothing" : "JSON";
  return [
    mutating ? "a change" : "a question",
    ...(streaming === "request" ? ["takes bytes"] : []),
    `answers ${answer}`,
    ...(revision === undefined ? [] : [`revision ${revision}`]),
    ...(identity === undefined ? [] : [`identity ${identity}`]),
  ].join(", ");
}
